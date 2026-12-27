import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ORDER_GROUP_RESERVATION_TTL_MS,
  applyChildOutcome,
  assertOrderGroupInvariants,
  closeOrderGroup,
  deriveOrderGroupState,
  isReservationExpired,
  nextPayableChild,
  orderGroupCheckoutGate,
  orderGroupDisclosure,
  orderGroupFeeCents,
  orderGroupNyExclusion,
  planOrderGroup,
  reservationRemainingMs,
} from '../src/lib/order-group.mjs';

const NOW = 1_800_000_000_000;
const BUYER = '11111111-1111-4111-8111-111111111111';
const SELLER_A = '22222222-2222-4222-8222-222222222222';
const SELLER_B = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';
const listing = (n) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;
const shipTo = (state = 'NJ', postal_code = '07030') => ({
  name: 'Fixture Buyer',
  address: {line1: '1 Fixture Way', city: 'Hoboken', state, postal_code, country: 'US'},
});
const twoSellerItems = () => [
  {listingId: listing(1), sellerId: SELLER_B, destination: 'acct_sellerB', unitPriceCents: 10000, quantity: 1},
  {listingId: listing(2), sellerId: SELLER_A, destination: 'acct_sellerA', unitPriceCents: 15000, quantity: 1},
  {listingId: listing(3), sellerId: SELLER_A, destination: 'acct_sellerA', unitPriceCents: 5000, quantity: 2},
];
const plan = (overrides = {}) => planOrderGroup({
  groupId: GROUP, buyerId: BUYER, items: twoSellerItems(), shipTo: shipTo(), now: NOW, ...overrides,
});

test('groups items into one child order per seller with per-child subtotals', () => {
  const group = plan();
  assert.equal(group.childCount, 2);
  assert.equal(group.paymentCount, 2);
  // Deterministic order by seller id; seller A's two lines merge into one child.
  assert.equal(group.children[0].sellerId, SELLER_A);
  assert.equal(group.children[0].items.length, 2);
  assert.equal(group.children[0].merchandiseCents, 25000);
  assert.equal(group.children[1].sellerId, SELLER_B);
  assert.equal(group.children[1].merchandiseCents, 10000);
  assert.equal(group.merchandiseCents, 35000);
  assert.equal(group.totalCents, 35000);
  assert.equal(group.state, 'paying');
  assert.equal(group.livemode, false);
  assert.equal(assertOrderGroupInvariants(group), true);
});

test('7% fee is computed per child as a direct-charge application fee', () => {
  const group = plan();
  assert.equal(group.children[0].feeCents, 1750);
  assert.equal(group.children[1].feeCents, 700);
  assert.equal(group.feeCents, 2450);
  for (const child of group.children) {
    assert.equal(child.directCharge.chargeType, 'direct');
    assert.equal(child.directCharge.stripeAccount, child.destination);
    assert.equal(child.directCharge.applicationFeeAmount, child.feeCents);
    assert.equal(child.directCharge.transferData, null);
    assert.equal(child.directCharge.onBehalfOf, null);
    assert.equal(child.sellerNetBeforeProcessingCents, child.merchandiseCents - child.feeCents);
  }
  // Rounding matches ordinaryFeeCents / quoteSellerFees (round half up).
  assert.equal(orderGroupFeeCents(4900), 343);
  assert.equal(orderGroupFeeCents(715), 50); // 50.05 -> 50
  assert.equal(orderGroupFeeCents(750), 53); // 52.5 -> 53
  // Per-child rounding can differ from rounding the group total; per-child wins.
  const odd = planOrderGroup({
    groupId: GROUP, buyerId: BUYER, shipTo: shipTo(), now: NOW,
    items: [
      {listingId: listing(1), sellerId: SELLER_A, destination: 'acct_sellerA', unitPriceCents: 750, quantity: 1},
      {listingId: listing(2), sellerId: SELLER_B, destination: 'acct_sellerB', unitPriceCents: 750, quantity: 1},
    ],
  });
  assert.equal(odd.feeCents, 106);
  assert.equal(orderGroupFeeCents(1500), 105);
});

test('disclosure honestly states N separate payments and partial success', () => {
  const group = plan();
  assert.match(group.disclosure, /2 separate payments — one to each seller — totaling \$350\.00/);
  assert.match(group.disclosure, /2 separate charges/);
  assert.match(group.disclosure, /successful order stays paid/);
  assert.match(orderGroupDisclosure({paymentCount: 1, totalCents: 4900}), /1 payment of \$49\.00/);
  assert.match(orderGroupDisclosure({paymentCount: 0, totalCents: 0}), /Nothing will be charged/);
});

test('NY exclusion is evaluated per child and blocks every child', () => {
  for (const bad of [shipTo('NY', '10001'), shipTo('NJ', '11201'), shipTo('CT', '06390'), shipTo('NJ', '00501')]) {
    const group = plan({shipTo: bad});
    assert.equal(group.paymentCount, 0);
    assert.ok(group.children.every((child) => child.nyExcluded && child.status === 'blocked_ny'));
    assert.ok(group.children.every((child) => child.nyExclusionReason));
    assert.equal(group.state, 'expired'); // none paid, nothing payable
    assert.equal(nextPayableChild(group, NOW), null);
  }
  assert.deepEqual(orderGroupNyExclusion(shipTo()), {excluded: false, reason: null});
  assert.equal(orderGroupNyExclusion(null).excluded, true);
  assert.equal(orderGroupNyExclusion(shipTo('NJ', 'bad')).excluded, true);
});

test('gate defaults closed and only opens for non-production test mode', () => {
  assert.equal(orderGroupCheckoutGate({}).open, false);
  assert.equal(orderGroupCheckoutGate({ORDER_GROUP_CHECKOUT_ENABLED: 'live', STRIPE_MODE: 'test'}).open, false);
  assert.match(
    orderGroupCheckoutGate({ORDER_GROUP_CHECKOUT_ENABLED: 'live', STRIPE_MODE: 'test'}).reasons.join(),
    /live_not_authorized/,
  );
  assert.equal(orderGroupCheckoutGate({
    ORDER_GROUP_CHECKOUT_ENABLED: 'test', STRIPE_MODE: 'live',
  }).open, false);
  assert.equal(orderGroupCheckoutGate({
    ORDER_GROUP_CHECKOUT_ENABLED: 'test', STRIPE_MODE: 'test', VERCEL_ENV: 'production',
  }).open, false);
  const open = orderGroupCheckoutGate({
    ORDER_GROUP_CHECKOUT_ENABLED: 'test', STRIPE_MODE: 'test', VERCEL_ENV: 'preview',
  });
  assert.deepEqual({...open, reasons: [...open.reasons]},
    {open: true, mode: 'test', livemode: false, reasons: []});
});

test('idempotency keys are per child, stable on retry, changed by amounts', () => {
  const first = plan();
  const retry = plan();
  assert.deepEqual(
    first.children.map((child) => child.idempotencyKey),
    retry.children.map((child) => child.idempotencyKey),
  );
  assert.notEqual(first.children[0].idempotencyKey, first.children[1].idempotencyKey);
  const repriced = plan({
    items: twoSellerItems().map((item, i) => (i === 0 ? {...item, unitPriceCents: 10001} : item)),
  });
  // Only the changed seller's key changes; the untouched child replays safely.
  assert.equal(repriced.children[0].idempotencyKey, first.children[0].idempotencyKey);
  assert.notEqual(repriced.children[1].idempotencyKey, first.children[1].idempotencyKey);
});

test('reservation TTL bounds payment and expiry', () => {
  const group = plan();
  assert.equal(group.expiresAt, NOW + ORDER_GROUP_RESERVATION_TTL_MS);
  assert.equal(reservationRemainingMs(group, NOW), ORDER_GROUP_RESERVATION_TTL_MS);
  assert.equal(isReservationExpired(group, group.expiresAt - 1), false);
  assert.equal(isReservationExpired(group, group.expiresAt), true);
  assert.equal(nextPayableChild(group, group.expiresAt), null);
  assert.throws(() => plan({ttlMs: 60_000}), /Invalid reservation TTL/);
  assert.throws(() => plan({ttlMs: 2 * 60 * 60 * 1000}), /Invalid reservation TTL/);
});

test('state machine: paying -> partially_paid -> complete, sequential next child', () => {
  const group = plan();
  assert.equal(nextPayableChild(group, NOW).sellerId, SELLER_A);
  const one = applyChildOutcome(group, group.children[0].childKey, 'paid', NOW + 1000);
  assert.equal(one.applied, true);
  assert.equal(one.group.state, 'partially_paid');
  assert.equal(nextPayableChild(one.group, NOW + 1000).sellerId, SELLER_B);
  const both = applyChildOutcome(one.group, one.group.children[1].childKey, 'paid', NOW + 2000);
  assert.equal(both.group.state, 'complete');
  assert.equal(nextPayableChild(both.group, NOW + 2000), null);
  // Original plan is immutable.
  assert.equal(group.state, 'paying');
  assert.equal(group.children[0].status, 'reserved');
});

test('partial failure: failed child is retryable, paid child stays paid', () => {
  const group = plan();
  const paid = applyChildOutcome(group, group.children[0].childKey, 'paid', NOW).group;
  const failed = applyChildOutcome(paid, paid.children[1].childKey, 'failed', NOW);
  assert.equal(failed.group.state, 'partially_paid');
  assert.equal(nextPayableChild(failed.group, NOW).sellerId, SELLER_B);
  const retried = applyChildOutcome(failed.group, failed.group.children[1].childKey, 'paid', NOW);
  assert.equal(retried.group.state, 'complete');
});

test('duplicate outcomes are no-ops; paid is terminal', () => {
  const group = plan();
  const paid = applyChildOutcome(group, group.children[0].childKey, 'paid', NOW);
  const replay = applyChildOutcome(paid.group, paid.group.children[0].childKey, 'paid', NOW);
  assert.equal(replay.applied, false);
  assert.equal(replay.duplicate, true);
  const unpay = applyChildOutcome(paid.group, paid.group.children[0].childKey, 'failed', NOW);
  assert.equal(unpay.applied, false);
  assert.equal(unpay.group.children[0].status, 'paid');
});

test('late paid outcome after expiry/cancel flags reconciliation, never applies', () => {
  const group = plan();
  const expired = closeOrderGroup(group, 'expire', group.expiresAt);
  assert.equal(expired.state, 'expired');
  const late = applyChildOutcome(expired, expired.children[0].childKey, 'paid', group.expiresAt + 1);
  assert.equal(late.applied, false);
  assert.equal(late.needsReconciliation, true);
  assert.equal(late.group.children[0].status, 'expired');
});

test('expire/cancel after partial payment keeps the paid child and state', () => {
  const group = plan();
  const paid = applyChildOutcome(group, group.children[0].childKey, 'paid', NOW).group;
  const cancelled = closeOrderGroup(paid, 'cancel', NOW);
  assert.equal(cancelled.state, 'partially_paid');
  assert.equal(cancelled.children[0].status, 'paid');
  assert.equal(cancelled.children[1].status, 'cancelled');
  const fresh = closeOrderGroup(plan(), 'cancel', NOW);
  assert.equal(fresh.state, 'cancelled');
});

test('deriveOrderGroupState covers the full state machine', () => {
  const kids = (...statuses) => statuses.map((status) => ({status}));
  assert.equal(deriveOrderGroupState(kids('reserved', 'reserved'), NOW, NOW + 1), 'paying');
  assert.equal(deriveOrderGroupState(kids('failed', 'reserved'), NOW, NOW + 1), 'paying');
  assert.equal(deriveOrderGroupState(kids('paid', 'failed'), NOW, NOW + 1), 'partially_paid');
  assert.equal(deriveOrderGroupState(kids('paid', 'expired'), NOW, NOW + 1), 'partially_paid');
  assert.equal(deriveOrderGroupState(kids('paid', 'paid'), NOW, NOW + 1), 'complete');
  assert.equal(deriveOrderGroupState(kids('expired', 'expired'), NOW, NOW + 1), 'expired');
  assert.equal(deriveOrderGroupState(kids('cancelled', 'blocked_ny'), NOW, NOW + 1), 'cancelled');
  assert.equal(deriveOrderGroupState(kids('reserved', 'reserved'), NOW + 2, NOW + 1), 'expired');
  assert.throws(() => deriveOrderGroupState(kids('bogus'), NOW, NOW + 1), /Invalid child status/);
});

test('planning rejects unsafe or inconsistent input', () => {
  assert.throws(() => plan({items: []}), /no items/);
  assert.throws(() => plan({
    items: [{listingId: listing(1), sellerId: BUYER, destination: 'acct_x', unitPriceCents: 5000, quantity: 1}],
  }), /own listing/);
  assert.throws(() => plan({
    items: [
      {listingId: listing(1), sellerId: SELLER_A, destination: 'acct_one', unitPriceCents: 5000, quantity: 1},
      {listingId: listing(1), sellerId: SELLER_B, destination: 'acct_two', unitPriceCents: 5000, quantity: 1},
    ],
  }), /Duplicate listing/);
  assert.throws(() => plan({
    items: [
      {listingId: listing(1), sellerId: SELLER_A, destination: 'acct_one', unitPriceCents: 5000, quantity: 1},
      {listingId: listing(2), sellerId: SELLER_A, destination: 'acct_two', unitPriceCents: 5000, quantity: 1},
    ],
  }), /conflicting destinations/);
  assert.throws(() => plan({
    items: [{listingId: listing(1), sellerId: SELLER_A, destination: 'not-an-account', unitPriceCents: 5000, quantity: 1}],
  }), /destination/);
  assert.throws(() => plan({
    items: [{listingId: listing(1), sellerId: SELLER_A, destination: 'acct_one', unitPriceCents: 49, quantity: 1}],
  }), /unit price/);
  assert.throws(() => plan({
    items: [{listingId: listing(1), sellerId: SELLER_A, destination: 'acct_one', unitPriceCents: 5000.5, quantity: 1}],
  }), /unit price/);
});
