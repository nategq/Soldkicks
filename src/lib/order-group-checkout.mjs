// Order-group checkout route core (WS4): the gated route's logic with every
// I/O dependency injected, so it is unit-testable without Stripe/Supabase.
//
// Safety posture, in order:
//   1. Gate first: unless orderGroupCheckoutGate() reports the
//      non-production test posture, this refuses with 404 before any
//      dependency is touched. Production and live mode can never open it.
//   2. Prices, sellers and Stripe destinations come only from the injected
//      server-verified item loader, never from request JSON. The request
//      carries listing ids, a group id (retry key) and the ship-to only.
//   3. Unique pairs only: quantity must be 1 per listing in this slice.
//   4. NY exclusion is evaluated per child at plan time; a blocked child
//      refuses the whole group before any reservation is written.
//   5. Reservation (durable RPC, controls.intake_open defaults false in the
//      SQL candidate) happens before any Checkout session exists, so a
//      session is never created against unreserved stock. If the SQL is
//      not mounted or intake is closed, the reservation fails and no
//      session is created.
//   6. Only the first child's session is created; the buyer pays sellers
//      one at a time under the separate-payments disclosure. Retrying with
//      the same group id + items replays the reservation idempotently and
//      recreates the same session under the child's idempotency key.
import {orderGroupCheckoutGate, planOrderGroup} from './order-group.mjs';
import {buildOrderGroupChildCheckout} from './order-group-reservation.mjs';

export class OrderGroupCheckoutError extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function validateInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new OrderGroupCheckoutError('Invalid request data', 400);
  }
  if (typeof input.groupId !== 'string' || !uuid.test(input.groupId)) {
    throw new OrderGroupCheckoutError('Invalid order group', 400);
  }
  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 20) {
    throw new OrderGroupCheckoutError('Your bag is empty or too large for group checkout.', 400);
  }
  const seen = new Set();
  const items = input.items.map((item) => {
    if (!item || typeof item.listingId !== 'string' || !uuid.test(item.listingId)) {
      throw new OrderGroupCheckoutError('Invalid bag item', 400);
    }
    const listingId = item.listingId.toLowerCase();
    if (seen.has(listingId)) throw new OrderGroupCheckoutError('Duplicate bag item', 400);
    seen.add(listingId);
    if (item.quantity !== undefined && item.quantity !== 1) {
      throw new OrderGroupCheckoutError(
        'Group checkout currently supports one of each pair. Remove extra quantities to continue.', 400);
    }
    return {listingId, quantity: 1};
  });
  const shipTo = input.shipTo;
  const address = shipTo?.address;
  if (!address || typeof address !== 'object'
    || typeof address.state !== 'string' || typeof address.postal_code !== 'string'
    || typeof address.country !== 'string') {
    throw new OrderGroupCheckoutError('Enter a complete U.S. shipping address.', 400);
  }
  return {groupId: input.groupId.toLowerCase(), items, shipTo};
}

export async function runOrderGroupCheckout({
  env, buyerId, input, now, origin, loadItems, reserve, createSession,
}) {
  const gate = orderGroupCheckoutGate(env ?? {});
  if (!gate.open) throw new OrderGroupCheckoutError('Not found', 404);
  if (typeof buyerId !== 'string' || !uuid.test(buyerId)) {
    throw new OrderGroupCheckoutError('Log in to continue', 401);
  }
  const {groupId, items, shipTo} = validateInput(input);

  const loaded = await loadItems(items.map((item) => item.listingId));
  const byId = new Map((Array.isArray(loaded) ? loaded : [])
    .map((row) => [String(row?.listingId ?? '').toLowerCase(), row]));
  const plannedItems = items.map(({listingId, quantity}) => {
    const row = byId.get(listingId);
    if (!row || row.available !== true) {
      throw new OrderGroupCheckoutError(
        'A pair in your bag is no longer available. Refresh your bag and try again.', 409);
    }
    if (row.sellerId === buyerId) {
      throw new OrderGroupCheckoutError('You cannot buy your own listing.', 409);
    }
    if (typeof row.destination !== 'string' || !/^acct_[A-Za-z0-9]+$/.test(row.destination)) {
      throw new OrderGroupCheckoutError(
        'A seller in your bag is not ready for group checkout yet.', 409);
    }
    return {
      listingId, quantity, sellerId: row.sellerId, destination: row.destination,
      unitPriceCents: row.unitPriceCents, title: typeof row.title === 'string' ? row.title : 'Sneakers',
    };
  });

  let group;
  try {
    group = planOrderGroup({
      groupId, buyerId, now, shipTo,
      items: plannedItems.map((item) => ({
        listingId: item.listingId, quantity: item.quantity, sellerId: item.sellerId,
        destination: item.destination, unitPriceCents: item.unitPriceCents,
      })),
    });
  } catch (error) {
    throw new OrderGroupCheckoutError(
      error instanceof Error ? error.message : 'Group checkout could not be planned.', 400);
  }
  if (group.children.some((child) => child.nyExcluded)) {
    throw new OrderGroupCheckoutError(
      'Group checkout cannot ship to New York yet. Nothing was reserved or charged.', 409,
      {disclosure: group.disclosure});
  }

  // Durable reservation first; intake_open=false (or unmounted SQL) fails
  // here, before any Stripe object exists.
  let reservation;
  try {
    reservation = await reserve(group, shipTo);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/intake_closed|does not exist|Could not find|schema cache/i.test(message)) {
      throw new OrderGroupCheckoutError(
        'Group checkout is not open yet. Nothing was reserved or charged.', 503);
    }
    if (/listing_conflict|group_conflict/i.test(message)) {
      throw new OrderGroupCheckoutError(
        'A pair in your bag was just reserved by another buyer. Refresh your bag.', 409);
    }
    throw new OrderGroupCheckoutError(
      'Group checkout is temporarily unavailable. Nothing was charged.', 503);
  }

  const first = group.children[0];
  const titles = plannedItems
    .filter((item) => item.sellerId === first.sellerId)
    .map((item) => item.title);
  const checkout = buildOrderGroupChildCheckout(env, group, first, {
    title: titles.join(' + ').slice(0, 120) || 'SoldKicks order',
    origin,
    shipping: shipTo.name && shipTo.address.line1
      ? {name: shipTo.name, address: shipTo.address} : undefined,
  });
  let session;
  try {
    session = await createSession(checkout);
  } catch {
    // Reservation stands until its TTL; the same group id retries safely.
    throw new OrderGroupCheckoutError(
      'Checkout could not start. Retry with the same bag; nothing was charged.',
      503, {groupId, retryable: true});
  }
  if (!session?.url || typeof session.url !== 'string'
    || !session.url.startsWith('https://checkout.stripe.com/')) {
    throw new OrderGroupCheckoutError(
      'Checkout could not start. Retry with the same bag; nothing was charged.',
      503, {groupId, retryable: true});
  }

  return Object.freeze({
    groupId,
    duplicate: reservation?.duplicate === true,
    livemode: false,
    disclosure: group.disclosure,
    paymentCount: group.paymentCount,
    totalCents: group.totalCents,
    expiresAt: group.expiresAt,
    checkout: Object.freeze({
      childKey: first.childKey, sellerId: first.sellerId,
      totalCents: first.totalCents, url: session.url,
    }),
    children: Object.freeze(group.children.map((child) => Object.freeze({
      childKey: child.childKey, sellerId: child.sellerId, status: child.status,
      totalCents: child.totalCents, feeCents: child.feeCents,
    }))),
  });
}
