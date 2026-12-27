// Order-group reservation prerequisites (integration continuation §4).
//
// Pure, immutable reservation book with the same semantics the SQL candidate
// enforces (supabase/release-candidates/soldkicks-phase12-order-groups.sql +
// soldkicks-phase12-order-group-rpcs.sql, neither applied):
//   - atomic all-or-nothing: every listing in the group is fenced, or none
//     is; a conflict leaves the book byte-identical (same reference);
//   - short shared TTL: reserved/failed children fence their listings only
//     until the group expires, a paying child fences past the TTL (payment
//     in flight), and a paid child fences forever -- mirroring the partial
//     unique index on items(listing_id);
//   - per-child idempotency: replaying the identical group (same child
//     digests) is a no-op duplicate, never a second hold;
//   - NY exclusion is re-checked per child at reservation time; a blocked
//     child refuses the whole reservation (the SQL candidate likewise
//     refuses to persist a NY ship-to), so no partial hold is created.
//
// The RPC wiring below is test-mode only: it hard-refuses unless
// orderGroupCheckoutGate() reports the non-production test posture. Live
// mode and production are refused before any client is touched. This module
// creates no Stripe objects and moves no money; the checkout-params builder
// only shapes the per-child direct-charge session a later gated route would
// create in the seller's Stripe-Account context (7% application fee, no
// transfer_data, no on_behalf_of), exactly as ordinary-buy-now-payments.ts.
import {
  ORDER_GROUP_FLOW,
  applyChildOutcome,
  assertOrderGroupInvariants,
  closeOrderGroup,
  orderGroupCheckoutGate,
  orderGroupNyExclusion,
} from './order-group.mjs';

export const ORDER_GROUP_RESERVE_RPC = 'phase12_order_group_reserve';
export const ORDER_GROUP_APPLY_OUTCOME_RPC = 'phase12_order_group_apply_outcome';

// Child statuses that fence a listing against another buyer. Mirrors the
// SQL partial unique index; terminal expired/cancelled/blocked release it.
export const ORDER_GROUP_FENCING_STATES = Object.freeze(['reserved', 'paying', 'failed', 'paid']);

function fail(message) {
  throw new Error(message);
}
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function requireNow(now) {
  if (!Number.isSafeInteger(now) || now <= 0) fail('Invalid reservation time');
  return now;
}
function requireGateOpen(env) {
  const gate = orderGroupCheckoutGate(env ?? {});
  if (!gate.open) {
    fail(`Order group checkout is closed: ${gate.reasons.join(', ')}`);
  }
  return gate;
}

// A child fences its listings while: paid (forever), paying (until the
// outcome lands, even past the TTL), or reserved/failed inside the TTL.
function childFences(child, group, now) {
  if (child.status === 'paid' || child.status === 'paying') return true;
  if (child.status === 'reserved' || child.status === 'failed') return now < group.expiresAt;
  return false;
}

export function createReservationBook() {
  return Object.freeze({reservations: Object.freeze([])});
}

function requireBook(book) {
  if (!isRecord(book) || !Array.isArray(book.reservations)) fail('Invalid reservation book');
  return book;
}

function groupListingIds(group) {
  return group.children.flatMap((child) => child.items.map((item) => item.listingId));
}

// Which reservation (if any) currently fences a listing.
export function listingFence(book, listingId, now) {
  requireBook(book);
  requireNow(now);
  for (const entry of book.reservations) {
    for (const child of entry.group.children) {
      if (!childFences(child, entry.group, now)) continue;
      if (child.items.some((item) => item.listingId === listingId)) {
        return Object.freeze({
          fenced: true,
          groupId: entry.group.groupId,
          childKey: child.childKey,
          status: child.status,
        });
      }
    }
  }
  return Object.freeze({fenced: false, groupId: null, childKey: null, status: null});
}

// Atomically reserve every listing in a planned group, or none of them.
// Returns {book, reserved, duplicate, reason, conflicts}; on any refusal
// the returned book is the input book, unchanged.
export function reserveOrderGroup(book, group, now) {
  requireBook(book);
  requireNow(now);
  assertOrderGroupInvariants(group);
  const refuse = (reason, extra = {}) => Object.freeze({
    book, reserved: false, duplicate: false, reason, conflicts: Object.freeze([]), ...extra,
  });

  if (group.livemode !== false) return refuse('livemode_not_authorized');
  if (now >= group.expiresAt) return refuse('reservation_expired');
  // NY exclusion per child: one blocked child refuses the whole group so a
  // partial hold can never strand the payable siblings.
  const blocked = group.children.filter((child) => child.nyExcluded || child.status === 'blocked_ny');
  if (blocked.length > 0) {
    return refuse('ny_excluded', {
      conflicts: Object.freeze(blocked.map((child) => child.childKey)),
    });
  }
  if (group.children.some((child) => child.status !== 'reserved')) {
    return refuse('child_not_reservable');
  }

  const existing = book.reservations.find((entry) => entry.group.groupId === group.groupId);
  if (existing) {
    const sameDigests = existing.group.children.length === group.children.length &&
      existing.group.children.every((child, i) => child.digest === group.children[i].digest);
    if (sameDigests && existing.group.buyerId === group.buyerId) {
      return Object.freeze({
        book, reserved: true, duplicate: true, reason: null, conflicts: Object.freeze([]),
      });
    }
    return refuse('group_conflict');
  }

  // Check every listing before holding any: this is the atomicity the SQL
  // advisory-lock ordering + partial unique index provide durably.
  const conflicts = [];
  for (const listingId of groupListingIds(group)) {
    const fence = listingFence(book, listingId, now);
    if (fence.fenced) conflicts.push(listingId);
  }
  if (conflicts.length > 0) {
    return refuse('listing_conflict', {conflicts: Object.freeze(conflicts)});
  }

  const entry = Object.freeze({group, reservedAt: now});
  return Object.freeze({
    book: Object.freeze({reservations: Object.freeze([...book.reservations, entry])}),
    reserved: true,
    duplicate: false,
    reason: null,
    conflicts: Object.freeze([]),
  });
}

function replaceGroup(book, groupId, nextGroup) {
  return Object.freeze({
    reservations: Object.freeze(book.reservations.map((entry) => (
      entry.group.groupId === groupId ? Object.freeze({...entry, group: nextGroup}) : entry
    ))),
  });
}

function findEntry(book, groupId) {
  const entry = book.reservations.find((candidate) => candidate.group.groupId === groupId);
  if (!entry) fail('Unknown order group reservation');
  return entry;
}

// Apply one child's payment outcome inside the book (webhook fan-in and
// retry paths share applyChildOutcome's duplicate/reconciliation rules).
export function applyReservationOutcome(book, groupId, childKey, outcome, now) {
  requireBook(book);
  requireNow(now);
  const entry = findEntry(book, groupId);
  const result = applyChildOutcome(entry.group, childKey, outcome, now);
  return Object.freeze({
    book: result.applied ? replaceGroup(book, groupId, result.group) : book,
    group: result.group,
    applied: result.applied,
    duplicate: result.duplicate,
    needsReconciliation: result.needsReconciliation,
  });
}

// Expire or cancel a reservation. Paid children keep fencing their listings
// and the group stays partially_paid, per the buyer disclosure.
export function closeReservation(book, groupId, action, now) {
  requireBook(book);
  requireNow(now);
  const entry = findEntry(book, groupId);
  const nextGroup = closeOrderGroup(entry.group, action, now);
  return Object.freeze({book: replaceGroup(book, groupId, nextGroup), group: nextGroup});
}

// Sweep every reservation whose TTL has passed. A group with a paying child
// is left alone (outcome in flight); paid children are never expired.
export function sweepExpiredReservations(book, now) {
  requireBook(book);
  requireNow(now);
  const expiredGroupIds = [];
  let nextBook = book;
  for (const entry of book.reservations) {
    const {group} = entry;
    if (now < group.expiresAt) continue;
    if (group.children.some((child) => child.status === 'paying')) continue;
    if (!group.children.some((child) => ['reserved', 'failed'].includes(child.status))) continue;
    nextBook = closeReservation(nextBook, group.groupId, 'expire', now).book;
    expiredGroupIds.push(group.groupId);
  }
  return Object.freeze({book: nextBook, expiredGroupIds: Object.freeze(expiredGroupIds)});
}

// --- Gated RPC candidate wiring -------------------------------------------
// Builds the exact argument object for the (unapplied) reservation RPC.
// The gate is checked first and the NY verdict is recomputed per child from
// the ship-to, never trusted from the plan alone.
export function buildOrderGroupReservationRpc(env, group, shipTo) {
  requireGateOpen(env);
  assertOrderGroupInvariants(group);
  if (group.livemode !== false) fail('Order group must not be live mode');
  const children = group.children.map((child) => {
    const ny = orderGroupNyExclusion(shipTo);
    if (ny.excluded || child.nyExcluded) {
      fail(`Order group child ${child.childKey} is blocked: ${ny.reason ?? child.nyExclusionReason}`);
    }
    return Object.freeze({
      child_index: child.index,
      seller_id: child.sellerId,
      destination: child.destination,
      merchandise_cents: child.merchandiseCents,
      fee_cents: child.feeCents,
      fee_bps: child.feeBps,
      charge_type: 'direct',
      ny_excluded: false,
      ny_exclusion_reason: null,
      digest: child.digest,
      idempotency_key: child.idempotencyKey,
      items: Object.freeze(child.items.map((item) => Object.freeze({
        listing_id: item.listingId,
        quantity: item.quantity,
        unit_price_cents: item.unitPriceCents,
        line_cents: item.lineCents,
      }))),
    });
  });
  const address = shipTo.address;
  return Object.freeze({
    rpc: ORDER_GROUP_RESERVE_RPC,
    args: Object.freeze({
      p_group_id: group.groupId,
      p_buyer_id: group.buyerId,
      p_flow: ORDER_GROUP_FLOW,
      p_livemode: false,
      p_currency: 'usd',
      // The exact separate-payments disclosure shown to the buyer, pinned.
      p_disclosure: group.disclosure,
      p_ship_state: address.state.trim().toUpperCase(),
      p_ship_postal_code: address.postal_code.trim(),
      p_ship_country: address.country,
      p_ttl_seconds: Math.round(group.ttlMs / 1000),
      p_children: Object.freeze(children),
    }),
  });
}

// Execute the reservation RPC through an injected Supabase-like client.
// The gate is evaluated before the client is touched, so a closed gate
// (including live/production) performs no I/O at all.
export async function executeOrderGroupReservation(client, env, group, shipTo) {
  const call = buildOrderGroupReservationRpc(env, group, shipTo);
  if (!client || typeof client.rpc !== 'function') fail('Invalid reservation client');
  const {data, error} = await client.rpc(call.rpc, call.args);
  if (error) throw error instanceof Error ? error : new Error(String(error.message ?? error));
  if (!isRecord(data) || data.group_id !== group.groupId || data.livemode !== false ||
      data.child_count !== group.childCount) {
    fail('Reservation RPC returned an unexpected result');
  }
  return Object.freeze({
    groupId: data.group_id,
    duplicate: data.duplicate === true,
    state: data.state,
    livemode: false,
  });
}

// Per-child direct-charge Checkout session shape for a later gated route.
// Caller must create it in the seller's Stripe-Account context using the
// returned stripeAccount + idempotencyKey; no transfer_data/on_behalf_of is
// ever present, and the 7% fee is the application fee on this child only.
export function buildOrderGroupChildCheckout(env, group, child, {title, origin, shipping} = {}) {
  requireGateOpen(env);
  assertOrderGroupInvariants(group);
  const planned = group.children.find((candidate) => candidate.childKey === child?.childKey);
  if (!planned || planned.digest !== child.digest) fail('Child does not belong to this order group');
  if (planned.nyExcluded || planned.status === 'blocked_ny') {
    fail(`Order group child ${planned.childKey} is blocked: ${planned.nyExclusionReason}`);
  }
  if (typeof title !== 'string' || !title.trim()) fail('Invalid checkout title');
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== 'https:' || url.username || url.password) {
    fail('Invalid order group checkout origin');
  }
  const metadata = Object.freeze({
    soldkicks_flow: ORDER_GROUP_FLOW,
    soldkicks_order_group_id: group.groupId,
    soldkicks_child_key: planned.childKey,
    soldkicks_seller: planned.sellerId,
    soldkicks_destination: planned.destination,
  });
  return Object.freeze({
    stripeAccount: planned.destination,
    idempotencyKey: planned.idempotencyKey,
    params: Object.freeze({
      mode: 'payment',
      allowed_payment_method_types: Object.freeze(['card']),
      currency: 'usd',
      line_items: Object.freeze([Object.freeze({
        quantity: 1,
        price_data: Object.freeze({
          currency: 'usd',
          unit_amount: planned.totalCents,
          product_data: Object.freeze({name: title}),
        }),
      })]),
      client_reference_id: planned.childKey,
      metadata,
      payment_intent_data: Object.freeze({
        application_fee_amount: planned.feeCents,
        metadata,
        ...(shipping ? {shipping} : {}),
      }),
      success_url: `${origin}/orders/group`,
      cancel_url: `${origin}/orders/group`,
    }),
  });
}
