// Phase12-C order-group checkout: pure planning and state logic only.
//
// A bag spanning several sellers becomes one child order per seller. Each
// child is its own direct charge on that seller's connected Stripe account
// (caller must use the seller's Stripe-Account context, exactly as in
// ordinary-buy-now-payments.ts): no platform charge, no transfer_data, no
// on_behalf_of. The 7% marketplace fee is the application_fee_amount on each
// child, computed per child -- never once on the group total.
//
// This module performs no I/O, creates no Stripe objects, and moves no
// money. Gates default closed; the only posture it can report open is
// non-production test mode. Live mode is never authorized here.
import {createHash} from 'node:crypto';

export const ORDER_GROUP_FLOW = 'soldkicks-order-group-v1';
export const ORDER_GROUP_FEE_BPS = 700; // 7%, matches seller-fees.ts
export const ORDER_GROUP_RESERVATION_TTL_MS = 30 * 60 * 1000;
export const ORDER_GROUP_MIN_TTL_MS = 5 * 60 * 1000;
export const ORDER_GROUP_MAX_TTL_MS = 60 * 60 * 1000;
export const ORDER_GROUP_MAX_ITEMS = 20; // matches shopping-bag bagLimit
export const ORDER_GROUP_MAX_CHILDREN = 10;
export const ORDER_GROUP_MAX_CHILD_CENTS = 99_999_999;

export const ORDER_GROUP_STATES = Object.freeze([
  'paying', 'partially_paid', 'complete', 'expired', 'cancelled',
]);
export const ORDER_GROUP_CHILD_STATES = Object.freeze([
  'reserved', 'paying', 'paid', 'failed', 'expired', 'cancelled', 'blocked_ny',
]);

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const accountId = /^acct_[A-Za-z0-9]+$/;
// Same NY exclusion as ordinary-beta-shipping.ts: state NY, plus USPS ZIP
// ranges 005xx and 100-149, plus Fishers Island 06390. A ZIP in those ranges
// is excluded even if the stated state says otherwise (mislabeled state must
// not slip a NY delivery through), and state NY is excluded whatever ZIP.
const nyPostal = /^(?:005\d{2}|1[0-4]\d{3}|06390)(?:-\d{4})?$/;

function fail(message) {
  throw new Error(message);
}
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function requireUuid(value, label) {
  if (typeof value !== 'string' || !uuid.test(value)) fail(`Invalid ${label}`);
  return value.toLowerCase();
}
function requireCents(value, label, {min = 0, max = ORDER_GROUP_MAX_CHILD_CENTS} = {}) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`Invalid ${label}`);
  return value;
}

// Identical rounding to ordinaryFeeCents / quoteSellerFees: round-half-up.
export function orderGroupFeeCents(merchandiseCents) {
  requireCents(merchandiseCents, 'merchandise amount');
  return Math.floor((merchandiseCents * 7 + 50) / 100);
}

export function formatCents(cents) {
  requireCents(cents, 'amount', {max: Number.MAX_SAFE_INTEGER});
  return `$${(cents / 100).toFixed(2)}`;
}

// Gate: closed unless every condition for a non-production test posture is
// present. 'live' is a hard refusal, production is a hard refusal, and any
// contradictory or missing flag fails closed with named reasons.
export function orderGroupCheckoutGate(env = {}) {
  const reasons = [];
  const flag = typeof env.ORDER_GROUP_CHECKOUT_ENABLED === 'string'
    ? env.ORDER_GROUP_CHECKOUT_ENABLED.trim() : '';
  if (flag === 'live') reasons.push('live_not_authorized');
  else if (flag !== 'test') reasons.push('order_group_checkout_not_enabled');
  if (env.STRIPE_MODE !== 'test') reasons.push('stripe_mode_not_test');
  if (env.VERCEL_ENV === 'production') reasons.push('production_closed');
  const open = reasons.length === 0;
  return Object.freeze({
    open,
    mode: open ? 'test' : 'closed',
    livemode: false,
    reasons: Object.freeze(reasons),
  });
}

// Per-child NY exclusion. Evaluated for every child (not once for the group)
// so a child can never inherit a group-level "allowed" verdict, and so the
// SQL candidate can store the verdict on each child row.
export function orderGroupNyExclusion(shipTo) {
  if (!isRecord(shipTo) || !isRecord(shipTo.address)) {
    return Object.freeze({excluded: true, reason: 'ship_to_missing'});
  }
  const {state, postal_code: postalCode, country} = shipTo.address;
  if (country !== 'US') return Object.freeze({excluded: true, reason: 'country_not_us'});
  if (typeof state !== 'string' || !/^[A-Z]{2}$/.test(state.trim().toUpperCase())) {
    return Object.freeze({excluded: true, reason: 'state_invalid'});
  }
  if (typeof postalCode !== 'string' || !/^\d{5}(?:-\d{4})?$/.test(postalCode.trim())) {
    return Object.freeze({excluded: true, reason: 'postal_code_invalid'});
  }
  if (state.trim().toUpperCase() === 'NY') {
    return Object.freeze({excluded: true, reason: 'ny_state_excluded'});
  }
  if (nyPostal.test(postalCode.trim())) {
    return Object.freeze({excluded: true, reason: 'ny_postal_code_excluded'});
  }
  return Object.freeze({excluded: false, reason: null});
}

function canonicalChildDigest({groupId, buyerId, sellerId, destination, items, merchandiseCents, feeCents}) {
  const canonical = JSON.stringify([
    ORDER_GROUP_FLOW, groupId, buyerId, sellerId, destination,
    items.map((item) => [item.listingId, item.quantity, item.unitPriceCents]),
    merchandiseCents, feeCents,
  ]);
  return createHash('sha256').update(canonical).digest('hex');
}

// Deterministic per-child idempotency key. Re-planning the identical child
// (same group, seller, items, amounts) yields the identical key, so a retry
// replays instead of double-charging. Any change to items or amounts yields
// a different key, because reusing a Stripe idempotency key with different
// parameters is an error, not a retry.
export function orderGroupChildIdempotencyKey(child) {
  if (!isRecord(child) || typeof child.digest !== 'string' || !/^[a-f0-9]{64}$/.test(child.digest)) {
    fail('Invalid child digest');
  }
  requireUuid(child.sellerId, 'seller id');
  return `${ORDER_GROUP_FLOW}:${child.digest}`;
}

// Plan a group from server-verified bag lines. Prices, sellers, and
// destinations must come from the server catalog / seller records, never
// from request JSON; this function validates shape and arithmetic only.
// Shipping is included in the price and no tax line is added, matching the
// ordinary buy-now release scope; NY delivery is excluded per child and
// other-state tax treatment remains a launch gate (see the design doc).
export function planOrderGroup(input) {
  if (!isRecord(input)) fail('Invalid order group input');
  const groupId = requireUuid(input.groupId, 'group id');
  const buyerId = requireUuid(input.buyerId, 'buyer id');
  const now = input.now;
  if (!Number.isSafeInteger(now) || now <= 0) fail('Invalid planning time');
  const ttlMs = input.ttlMs ?? ORDER_GROUP_RESERVATION_TTL_MS;
  if (!Number.isSafeInteger(ttlMs) || ttlMs < ORDER_GROUP_MIN_TTL_MS || ttlMs > ORDER_GROUP_MAX_TTL_MS) {
    fail('Invalid reservation TTL');
  }
  if (!Array.isArray(input.items) || input.items.length === 0) fail('Order group has no items');
  if (input.items.length > ORDER_GROUP_MAX_ITEMS) fail('Order group has too many items');

  const seenListings = new Set();
  const bySeller = new Map();
  for (const raw of input.items) {
    if (!isRecord(raw)) fail('Invalid order group item');
    const listingId = requireUuid(raw.listingId, 'listing id');
    const sellerId = requireUuid(raw.sellerId, 'seller id');
    if (typeof raw.destination !== 'string' || !accountId.test(raw.destination)) {
      fail('Invalid seller destination');
    }
    if (sellerId === buyerId) fail('Buyer cannot buy their own listing');
    if (seenListings.has(listingId)) fail('Duplicate listing in order group');
    seenListings.add(listingId);
    const quantity = raw.quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10_000) {
      fail('Invalid item quantity');
    }
    const unitPriceCents = requireCents(raw.unitPriceCents, 'unit price', {min: 50});
    const lineCents = unitPriceCents * quantity;
    if (!Number.isSafeInteger(lineCents) || lineCents > ORDER_GROUP_MAX_CHILD_CENTS) {
      fail('Item line total out of range');
    }
    const existing = bySeller.get(sellerId);
    if (existing && existing.destination !== raw.destination) {
      fail('Seller has conflicting destinations');
    }
    const child = existing ?? {sellerId, destination: raw.destination, items: []};
    child.items.push(Object.freeze({listingId, quantity, unitPriceCents, lineCents}));
    bySeller.set(sellerId, child);
  }
  if (bySeller.size > ORDER_GROUP_MAX_CHILDREN) fail('Order group has too many sellers');

  const expiresAt = now + ttlMs;
  // Deterministic child order (by seller id) so disclosure, payment
  // sequence, and retries are stable across re-plans.
  const children = [...bySeller.values()]
    .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1))
    .map((child, index) => {
      const items = [...child.items].sort((a, b) => (a.listingId < b.listingId ? -1 : 1));
      const merchandiseCents = items.reduce((sum, item) => sum + item.lineCents, 0);
      requireCents(merchandiseCents, 'child subtotal', {min: 50});
      const feeCents = orderGroupFeeCents(merchandiseCents);
      const ny = orderGroupNyExclusion(input.shipTo);
      const digest = canonicalChildDigest({
        groupId, buyerId, sellerId: child.sellerId, destination: child.destination,
        items, merchandiseCents, feeCents,
      });
      const planned = {
        childKey: `${groupId}:${child.sellerId}`,
        index,
        sellerId: child.sellerId,
        destination: child.destination,
        items: Object.freeze(items),
        merchandiseCents,
        shippingCents: 0, // included in price, ordinary release scope
        taxCents: 0, // no tax line in this design; NY excluded, see doc
        totalCents: merchandiseCents,
        feeCents,
        feeBps: ORDER_GROUP_FEE_BPS,
        sellerNetBeforeProcessingCents: merchandiseCents - feeCents,
        // Direct-charge design: charge lives on the seller's account, the
        // 7% fee is the application fee, nothing is transferred.
        directCharge: Object.freeze({
          chargeType: 'direct',
          stripeAccount: child.destination,
          applicationFeeAmount: feeCents,
          transferData: null,
          onBehalfOf: null,
        }),
        nyExcluded: ny.excluded,
        nyExclusionReason: ny.reason,
        status: ny.excluded ? 'blocked_ny' : 'reserved',
        digest,
        expiresAt,
      };
      return Object.freeze({...planned, idempotencyKey: orderGroupChildIdempotencyKey(planned)});
    });

  const merchandiseCents = children.reduce((sum, child) => sum + child.merchandiseCents, 0);
  const feeCents = children.reduce((sum, child) => sum + child.feeCents, 0);
  const payable = children.filter((child) => !child.nyExcluded);
  const group = {
    groupId,
    buyerId,
    flow: ORDER_GROUP_FLOW,
    livemode: false,
    currency: 'usd',
    children: Object.freeze(children),
    childCount: children.length,
    paymentCount: payable.length,
    merchandiseCents,
    feeCents,
    totalCents: merchandiseCents,
    createdAt: now,
    expiresAt,
    ttlMs,
  };
  return Object.freeze({
    ...group,
    state: deriveOrderGroupState(children, now, expiresAt),
    disclosure: orderGroupDisclosure(group),
  });
}

// Honest disclosure: N sellers means N separate payments, charged one at a
// time, and a partial success is a real outcome the buyer must see before
// paying -- not fine print after a failure.
export function orderGroupDisclosure(group) {
  if (!isRecord(group) || !Number.isSafeInteger(group.paymentCount) || group.paymentCount < 0) {
    fail('Invalid order group for disclosure');
  }
  const n = group.paymentCount;
  const total = formatCents(group.totalCents ?? 0);
  if (n === 0) {
    return 'No payment can be taken for this order group: every seller order is blocked ' +
      '(for example, delivery to New York is not available for these orders). Nothing will be charged.';
  }
  if (n === 1) {
    return `You will make 1 payment of ${total} to the seller. ` +
      'If the payment fails, nothing is charged and the reservation is released when it expires.';
  }
  return `You will make ${n} separate payments — one to each seller — totaling ${total}. ` +
    'Each payment is charged separately, one after another, so you may see ' +
    `${n} separate charges. If one payment succeeds and another fails, the successful ` +
    'order stays paid and will ship; only the failed seller order is not charged. ' +
    'You can retry a failed payment while its reservation is still valid.';
}

const TERMINAL_CHILD = new Set(['paid', 'expired', 'cancelled', 'blocked_ny']);

// Group state is derived from child states, never stored independently in
// this layer, so it cannot drift from the children it summarizes.
//   complete       every child paid
//   partially_paid at least one paid, the rest anything else (incl. terminal)
//   expired        none paid and every child expired/blocked, or TTL passed
//   cancelled      none paid and every child cancelled/blocked
//   paying         otherwise (reserved/paying/failed children remain)
export function deriveOrderGroupState(children, now, expiresAt) {
  if (!Array.isArray(children) || children.length === 0) fail('Invalid children');
  const statuses = children.map((child) => child.status);
  for (const status of statuses) {
    if (!ORDER_GROUP_CHILD_STATES.includes(status)) fail(`Invalid child status: ${status}`);
  }
  const paid = statuses.filter((status) => status === 'paid').length;
  if (paid === statuses.length) return 'complete';
  if (paid > 0) return 'partially_paid';
  const open = statuses.some((status) => ['reserved', 'paying', 'failed'].includes(status));
  if (!open) {
    if (statuses.some((status) => status === 'cancelled') &&
        !statuses.some((status) => status === 'expired')) return 'cancelled';
    return 'expired';
  }
  if (Number.isSafeInteger(now) && Number.isSafeInteger(expiresAt) && now >= expiresAt &&
      !statuses.some((status) => status === 'paying')) {
    return 'expired';
  }
  return 'paying';
}

export function isReservationExpired(group, now) {
  return Number.isSafeInteger(now) && Number.isSafeInteger(group?.expiresAt) && now >= group.expiresAt;
}

export function reservationRemainingMs(group, now) {
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(group?.expiresAt)) fail('Invalid reservation time');
  return Math.max(0, group.expiresAt - now);
}

// Sequential payment: the next child the buyer should pay. Paid and blocked
// children are skipped; a failed child is retryable until the TTL passes;
// nothing is payable after expiry.
export function nextPayableChild(group, now) {
  if (!isRecord(group) || !Array.isArray(group.children)) fail('Invalid order group');
  if (isReservationExpired(group, now)) return null;
  return group.children.find((child) => ['reserved', 'failed'].includes(child.status)) ?? null;
}

const OUTCOME_TO_STATUS = Object.freeze({
  paid: 'paid',
  failed: 'failed',
  expired: 'expired',
  cancelled: 'cancelled',
  paying: 'paying',
});

// Apply one child's outcome immutably. Duplicate delivery of the same
// outcome (webhook replay, retry) is a no-op. A 'paid' outcome arriving for
// a child already expired/cancelled/blocked is NOT silently applied: money
// may have moved against a released reservation, so it is flagged for
// reconciliation and the stored state is left untouched. Paid is terminal:
// no later outcome un-pays a child here (refunds are a separate flow).
export function applyChildOutcome(group, childKey, outcome, now) {
  if (!isRecord(group) || !Array.isArray(group.children)) fail('Invalid order group');
  const nextStatus = OUTCOME_TO_STATUS[outcome];
  if (!nextStatus) fail(`Invalid child outcome: ${outcome}`);
  const target = group.children.find((child) => child.childKey === childKey);
  if (!target) fail('Unknown child order');

  const unchanged = (extra) => Object.freeze({
    group, applied: false, duplicate: false, needsReconciliation: false, ...extra,
  });
  if (target.status === nextStatus) return unchanged({duplicate: true});
  if (target.status === 'paid') return unchanged({duplicate: outcome === 'paid'});
  if (nextStatus === 'paid' && TERMINAL_CHILD.has(target.status)) {
    return unchanged({needsReconciliation: true});
  }
  if (nextStatus === 'paid' && isReservationExpired(group, now)) {
    return unchanged({needsReconciliation: true});
  }
  if (TERMINAL_CHILD.has(target.status)) return unchanged({duplicate: true});

  const children = group.children.map((child) => (child.childKey === childKey
    ? Object.freeze({...child, status: nextStatus})
    : child));
  const nextGroup = Object.freeze({
    ...group,
    children: Object.freeze(children),
    state: deriveOrderGroupState(children, now, group.expiresAt),
  });
  return Object.freeze({group: nextGroup, applied: true, duplicate: false, needsReconciliation: false});
}

// Expire or cancel the whole group. Paid children are never touched: with a
// partial success the group stays partially_paid and only the unpaid
// children move, which is exactly what the disclosure promised the buyer.
export function closeOrderGroup(group, action, now) {
  if (action !== 'expire' && action !== 'cancel') fail(`Invalid group close action: ${action}`);
  if (!isRecord(group) || !Array.isArray(group.children)) fail('Invalid order group');
  const nextStatus = action === 'expire' ? 'expired' : 'cancelled';
  const children = group.children.map((child) => (
    ['reserved', 'paying', 'failed'].includes(child.status)
      ? Object.freeze({...child, status: nextStatus})
      : child
  ));
  return Object.freeze({
    ...group,
    children: Object.freeze(children),
    state: deriveOrderGroupState(children, now, group.expiresAt),
  });
}

// Arithmetic invariants a caller (or SQL trigger) must be able to re-check
// before any session is created: child totals sum to the group total, each
// fee is the per-child 7%, and the direct-charge fields agree with the fee.
export function assertOrderGroupInvariants(group) {
  if (!isRecord(group) || !Array.isArray(group.children) || group.children.length === 0) {
    fail('Invalid order group');
  }
  let merchandise = 0;
  let fees = 0;
  const keys = new Set();
  for (const child of group.children) {
    if (child.totalCents !== child.merchandiseCents + child.shippingCents + child.taxCents) {
      fail('Child total does not match its parts');
    }
    if (child.feeCents !== orderGroupFeeCents(child.merchandiseCents)) {
      fail('Child fee is not the per-child 7% fee');
    }
    if (child.directCharge?.chargeType !== 'direct' ||
        child.directCharge?.stripeAccount !== child.destination ||
        child.directCharge?.applicationFeeAmount !== child.feeCents ||
        child.directCharge?.transferData !== null ||
        child.directCharge?.onBehalfOf !== null) {
      fail('Child direct-charge design is inconsistent');
    }
    if (keys.has(child.idempotencyKey)) fail('Duplicate child idempotency key');
    keys.add(child.idempotencyKey);
    merchandise += child.merchandiseCents;
    fees += child.feeCents;
  }
  if (group.merchandiseCents !== merchandise || group.totalCents !== merchandise ||
      group.feeCents !== fees) {
    fail('Group totals do not match child totals');
  }
  if (group.livemode !== false) fail('Order group must not be live mode');
  return true;
}
