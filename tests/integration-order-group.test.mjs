import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {planOrderGroup} from '../src/lib/order-group.mjs';
import {
  applyReservationOutcome,
  buildOrderGroupChildCheckout,
  buildOrderGroupReservationRpc,
  closeReservation,
  createReservationBook,
  executeOrderGroupReservation,
  listingFence,
  reserveOrderGroup,
  sweepExpiredReservations,
} from '../src/lib/order-group-reservation.mjs';
import {
  applyOrderGroupWebhook,
  classifyOrderGroupWebhookEvent,
  createOrderGroupWebhookState,
  executeOrderGroupOutcomeWrite,
  orderGroupChildMetadata,
} from '../src/lib/order-group-webhook.mjs';
import {orderGroupProgress} from '../src/lib/order-group-progress.mjs';

const NOW = 1_800_000_000_000;
const BUYER = '11111111-1111-4111-8111-111111111111';
const SELLER_A = '22222222-2222-4222-8222-222222222222';
const SELLER_B = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';
const GROUP_2 = '44444444-4444-4444-8444-444444444445';
const TEST_ENV = {ORDER_GROUP_CHECKOUT_ENABLED: 'test', STRIPE_MODE: 'test', VERCEL_ENV: 'preview'};
const listing = (n) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;
const shipTo = (state = 'NJ', postal_code = '07030') => ({
  name: 'Fixture Buyer',
  address: {line1: '1 Fixture Way', city: 'Hoboken', state, postal_code, country: 'US'},
});
const items = () => [
  {listingId: listing(1), sellerId: SELLER_A, destination: 'acct_sellerA', unitPriceCents: 750, quantity: 1},
  {listingId: listing(2), sellerId: SELLER_B, destination: 'acct_sellerB', unitPriceCents: 750, quantity: 1},
];
const plan = (overrides = {}) => planOrderGroup({
  groupId: GROUP, buyerId: BUYER, items: items(), shipTo: shipTo(), now: NOW, ...overrides,
});

function sessionEvent(group, child, overrides = {}) {
  return {
    id: 'evt_session1', type: 'checkout.session.completed', livemode: false,
    account: child.destination,
    data: {object: {
      id: 'cs_test_session1', mode: 'payment', status: 'complete', payment_status: 'paid',
      currency: 'usd', amount_total: child.totalCents, livemode: false,
      client_reference_id: child.childKey, payment_intent: 'pi_child1',
      metadata: {...orderGroupChildMetadata(group, child)},
      ...overrides.object,
    }},
    ...overrides.event,
  };
}
function intentEvent(group, child, type = 'payment_intent.succeeded', overrides = {}) {
  return {
    id: 'evt_intent1', type, livemode: false, account: child.destination,
    data: {object: {
      id: 'pi_child1', status: 'succeeded', currency: 'usd', livemode: false,
      amount: child.totalCents, amount_received: child.totalCents,
      application_fee_amount: child.feeCents, transfer_data: null, on_behalf_of: null,
      latest_charge: 'ch_child1',
      metadata: {...orderGroupChildMetadata(group, child)},
      ...overrides.object,
    }},
    ...overrides.event,
  };
}

// --- Reservation state machine ---------------------------------------------

test('reservation is atomic: a competing group gets nothing, book unchanged', () => {
  const group = plan();
  const first = reserveOrderGroup(createReservationBook(), group, NOW);
  assert.equal(first.reserved, true);
  assert.equal(listingFence(first.book, listing(1), NOW).groupId, GROUP);

  // Competing buyer wants listing 2 plus an uncontested listing 3: the
  // whole reservation is refused, listing 3 is not partially held.
  const rival = planOrderGroup({
    groupId: GROUP_2, buyerId: BUYER, shipTo: shipTo(), now: NOW,
    items: [
      {listingId: listing(2), sellerId: SELLER_A, destination: 'acct_sellerA', unitPriceCents: 5000, quantity: 1},
      {listingId: listing(3), sellerId: SELLER_B, destination: 'acct_sellerB', unitPriceCents: 5000, quantity: 1},
    ],
  });
  const refused = reserveOrderGroup(first.book, rival, NOW);
  assert.equal(refused.reserved, false);
  assert.equal(refused.reason, 'listing_conflict');
  assert.deepEqual([...refused.conflicts], [listing(2)]);
  assert.equal(refused.book, first.book);
  assert.equal(listingFence(first.book, listing(3), NOW).fenced, false);
});

test('reservation replay is an idempotent duplicate; changed group conflicts', () => {
  const group = plan();
  const first = reserveOrderGroup(createReservationBook(), group, NOW);
  const replay = reserveOrderGroup(first.book, plan(), NOW + 1000);
  assert.equal(replay.reserved, true);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.book, first.book);
  const changed = plan({items: items().map((item, i) => (i ? item : {...item, unitPriceCents: 751}))});
  const conflict = reserveOrderGroup(first.book, changed, NOW);
  assert.equal(conflict.reserved, false);
  assert.equal(conflict.reason, 'group_conflict');
});

test('NY exclusion refuses the whole reservation per child', () => {
  for (const bad of [shipTo('NY', '10001'), shipTo('NJ', '11201'), shipTo('CT', '06390')]) {
    const group = plan({shipTo: bad});
    assert.ok(group.children.every((child) => child.nyExcluded && child.status === 'blocked_ny'));
    const result = reserveOrderGroup(createReservationBook(), group, NOW);
    assert.equal(result.reserved, false);
    assert.equal(result.reason, 'ny_excluded');
    assert.equal(result.conflicts.length, 2);
    assert.throws(() => buildOrderGroupReservationRpc(TEST_ENV, group, bad), /blocked/);
    assert.throws(
      () => buildOrderGroupChildCheckout(TEST_ENV, group, group.children[0],
        {title: 'Fixture', origin: 'https://example.test'}),
      /blocked/,
    );
  }
  // A plan made for NJ cannot be re-pointed at NY at wiring time.
  assert.throws(() => buildOrderGroupReservationRpc(TEST_ENV, plan(), shipTo('NY', '10001')), /blocked/);
});

test('short TTL fences, then releases; paying and paid keep fencing', () => {
  const group = plan();
  const {book} = reserveOrderGroup(createReservationBook(), group, NOW);
  assert.equal(listingFence(book, listing(1), group.expiresAt - 1).fenced, true);
  assert.equal(listingFence(book, listing(1), group.expiresAt).fenced, false);

  // After expiry a rival can reserve the same listing.
  const rival = plan({groupId: GROUP_2, now: group.expiresAt});
  assert.equal(reserveOrderGroup(book, rival, group.expiresAt).reserved, true);

  // Paying child fences past the TTL; sweep leaves it alone.
  const paying = applyReservationOutcome(book, GROUP, group.children[0].childKey, 'paying', NOW);
  assert.equal(listingFence(paying.book, listing(1), group.expiresAt + 1000).fenced, true);
  const swept = sweepExpiredReservations(paying.book, group.expiresAt + 1000);
  assert.deepEqual([...swept.expiredGroupIds], []);
  assert.equal(swept.book.reservations[0].group.children[1].status, 'reserved');

  // Paid fences forever, including after a cancel of the remainder.
  const paid = applyReservationOutcome(book, GROUP, group.children[0].childKey, 'paid', NOW);
  const closed = closeReservation(paid.book, GROUP, 'cancel', NOW);
  assert.equal(closed.group.state, 'partially_paid');
  assert.equal(listingFence(closed.book, listing(1), NOW + 10 ** 12).fenced, true);
  assert.equal(listingFence(closed.book, listing(2), NOW).fenced, false);
});

test('sweep expires unpaid groups and frees their listings', () => {
  const group = plan();
  const {book} = reserveOrderGroup(createReservationBook(), group, NOW);
  const swept = sweepExpiredReservations(book, group.expiresAt);
  assert.deepEqual([...swept.expiredGroupIds], [GROUP]);
  assert.equal(swept.book.reservations[0].group.state, 'expired');
  assert.equal(listingFence(swept.book, listing(1), group.expiresAt).fenced, false);
});

// --- Gated RPC / checkout wiring --------------------------------------------

test('gate hard-refuses live, production, and closed postures before any I/O', async () => {
  const group = plan();
  for (const env of [
    {},
    {ORDER_GROUP_CHECKOUT_ENABLED: 'live', STRIPE_MODE: 'test'},
    {ORDER_GROUP_CHECKOUT_ENABLED: 'test', STRIPE_MODE: 'live'},
    {ORDER_GROUP_CHECKOUT_ENABLED: 'test', STRIPE_MODE: 'test', VERCEL_ENV: 'production'},
  ]) {
    assert.throws(() => buildOrderGroupReservationRpc(env, group, shipTo()), /closed/);
    assert.throws(
      () => buildOrderGroupChildCheckout(env, group, group.children[0],
        {title: 'Fixture', origin: 'https://example.test'}),
      /closed/,
    );
    let touched = false;
    const client = {rpc: async () => { touched = true; return {data: null, error: null}; }};
    await assert.rejects(executeOrderGroupReservation(client, env, group, shipTo()), /closed/);
    assert.equal(touched, false);
    assert.equal(classifyOrderGroupWebhookEvent(env, group, sessionEvent(group, group.children[0])).disposition,
      'refused');
  }
});

test('RPC args carry per-child 7% direct-charge fees and pinned disclosure', () => {
  const group = plan(); // two 750-cent children: 53 + 53, not 105 on the total
  const call = buildOrderGroupReservationRpc(TEST_ENV, group, shipTo());
  assert.equal(call.rpc, 'phase12_order_group_reserve');
  assert.equal(call.args.p_livemode, false);
  assert.equal(call.args.p_disclosure, group.disclosure);
  assert.match(call.args.p_disclosure, /2 separate payments/);
  assert.equal(call.args.p_ttl_seconds, 1800);
  assert.deepEqual(call.args.p_children.map((child) => child.fee_cents), [53, 53]);
  for (const child of call.args.p_children) {
    assert.equal(child.charge_type, 'direct');
    assert.equal(child.fee_bps, 700);
    assert.equal(child.ny_excluded, false);
    assert.match(child.idempotency_key, /^soldkicks-order-group-v1:[a-f0-9]{64}$/);
    assert.equal('transfer_data' in child, false);
    assert.equal('on_behalf_of' in child, false);
  }
});

test('child checkout is a direct charge on the seller account with 7% fee', () => {
  const group = plan();
  const child = group.children[0];
  const built = buildOrderGroupChildCheckout(TEST_ENV, group, child,
    {title: 'Fixture pair', origin: 'https://example.test'});
  assert.equal(built.stripeAccount, child.destination);
  assert.equal(built.idempotencyKey, child.idempotencyKey);
  assert.equal(built.params.payment_intent_data.application_fee_amount, 53);
  assert.equal(built.params.line_items[0].price_data.unit_amount, 750);
  assert.equal(built.params.metadata.soldkicks_order_group_id, GROUP);
  assert.equal(built.params.metadata.soldkicks_child_key, child.childKey);
  assert.equal('transfer_data' in built.params.payment_intent_data, false);
  assert.equal('on_behalf_of' in built.params.payment_intent_data, false);
});

test('execute wrappers validate RPC echoes and propagate errors', async () => {
  const group = plan();
  const ok = {rpc: async (name, args) => {
    assert.equal(name, 'phase12_order_group_reserve');
    assert.equal(args.p_group_id, GROUP);
    return {data: {group_id: GROUP, duplicate: false, state: 'paying', child_count: 2, livemode: false}, error: null};
  }};
  assert.equal((await executeOrderGroupReservation(ok, TEST_ENV, group, shipTo())).state, 'paying');
  const badEcho = {rpc: async () => ({data: {group_id: GROUP, livemode: true, child_count: 2}, error: null})};
  await assert.rejects(executeOrderGroupReservation(badEcho, TEST_ENV, group, shipTo()), /unexpected/);
  const failing = {rpc: async () => ({data: null, error: new Error('order_group_listing_conflict')})};
  await assert.rejects(executeOrderGroupReservation(failing, TEST_ENV, group, shipTo()), /listing_conflict/);
});

// --- Webhook fan-in ----------------------------------------------------------

test('webhook fan-in applies each child on its own account, idempotently', () => {
  const group = plan();
  let state = createOrderGroupWebhookState(group);
  const first = applyOrderGroupWebhook(state, TEST_ENV, sessionEvent(group, group.children[0]), NOW);
  assert.equal(first.applied, true);
  assert.equal(first.state.group.state, 'partially_paid');
  assert.equal(first.rpcCall.rpc, 'phase12_order_group_apply_outcome');
  assert.equal(first.rpcCall.args.p_outcome, 'paid');
  assert.equal(first.rpcCall.args.p_checkout_session_id, 'cs_test_session1');
  state = first.state;

  // Exact replay: duplicate by provider event id, no second write.
  const replay = applyOrderGroupWebhook(state, TEST_ENV, sessionEvent(group, group.children[0]), NOW);
  assert.equal(replay.disposition, 'duplicate');
  assert.equal(replay.rpcCall, null);
  assert.equal(replay.state, state);

  // Same outcome under a new event id: duplicate outcome, still no write.
  const again = applyOrderGroupWebhook(state, TEST_ENV,
    intentEvent(group, state.group.children[0]), NOW);
  assert.equal(again.applied, false);
  assert.equal(again.duplicate, true);
  assert.equal(again.rpcCall, null);

  const second = applyOrderGroupWebhook(again.state, TEST_ENV,
    intentEvent(group, group.children[1], 'payment_intent.succeeded',
      {event: {id: 'evt_intent2'}}), NOW);
  assert.equal(second.applied, true);
  assert.equal(second.state.group.state, 'complete');
});

test('processing is paying, never paid; failure is retryable partial failure', () => {
  const group = plan();
  let state = createOrderGroupWebhookState(group);
  const processing = applyOrderGroupWebhook(state, TEST_ENV,
    intentEvent(group, group.children[0], 'payment_intent.processing',
      {object: {status: 'processing', amount_received: 0}}), NOW);
  assert.equal(processing.outcome, 'paying');
  assert.equal(processing.state.group.children[0].status, 'paying');
  assert.equal(orderGroupProgress(processing.state.group, NOW).rows[0].label, 'Payment processing');
  state = processing.state;

  const paid = applyOrderGroupWebhook(state, TEST_ENV,
    sessionEvent(group, group.children[0], {event: {id: 'evt_paid1'}}), NOW);
  state = paid.state;
  const failed = applyOrderGroupWebhook(state, TEST_ENV,
    intentEvent(group, group.children[1], 'payment_intent.payment_failed',
      {event: {id: 'evt_failed1'}, object: {status: 'requires_payment_method', amount_received: 0}}), NOW);
  assert.equal(failed.state.group.state, 'partially_paid');
  const progress = orderGroupProgress(failed.state.group, NOW);
  assert.equal(progress.partialFailure, true);
  assert.equal(progress.paidCount, 1);
  assert.equal(progress.rows[1].retryable, true);
  assert.equal(progress.remainingCents, 750);
  assert.match(progress.headline, /1 of 2 payments complete/);
  assert.equal(progress.disclosure, group.disclosure);

  const retried = applyOrderGroupWebhook(failed.state, TEST_ENV,
    sessionEvent(group, group.children[1], {event: {id: 'evt_paid2'}}), NOW);
  assert.equal(retried.state.group.state, 'complete');
});

test('late paid outcome flags reconciliation and writes only the flag', () => {
  const group = plan();
  const state = createOrderGroupWebhookState(group);
  const late = applyOrderGroupWebhook(state, TEST_ENV,
    sessionEvent(group, group.children[0]), group.expiresAt + 1);
  assert.equal(late.applied, false);
  assert.equal(late.needsReconciliation, true);
  assert.equal(late.disposition, 'reconciliation');
  assert.equal(late.state.group.children[0].status, 'reserved');
  assert.equal(late.rpcCall.args.p_outcome, 'reconciliation_required');
});

test('webhook refuses live, wrong-account, wrong-amount, and non-direct events', () => {
  const group = plan();
  const child = group.children[0];
  const cases = [
    [sessionEvent(group, child, {event: {livemode: true}}), 'livemode_not_authorized'],
    [sessionEvent(group, child, {event: {account: 'acct_someoneElse'}}), 'account_mismatch'],
    [sessionEvent(group, child, {object: {amount_total: 749}}), 'session_mismatch'],
    [sessionEvent(group, child, {object: {id: 'cs_live_session1'}}), 'session_not_test_mode'],
    [sessionEvent(group, child, {object: {payment_status: 'unpaid', status: 'open'}}), 'session_not_paid'],
    [intentEvent(group, child, 'payment_intent.succeeded', {object: {application_fee_amount: 52}}),
      'intent_not_direct_charge'],
    [intentEvent(group, child, 'payment_intent.succeeded',
      {object: {transfer_data: {destination: 'acct_sellerA'}}}), 'intent_not_direct_charge'],
    [intentEvent(group, child, 'payment_intent.succeeded', {object: {on_behalf_of: 'acct_sellerA'}}),
      'intent_not_direct_charge'],
  ];
  for (const [event, reason] of cases) {
    const classified = classifyOrderGroupWebhookEvent(TEST_ENV, group, event);
    assert.equal(classified.disposition, 'refused', reason);
    assert.equal(classified.reason, reason);
  }
  // Allowlist: unknown types and other flows are ignored, not applied.
  assert.equal(classifyOrderGroupWebhookEvent(TEST_ENV, group,
    {...sessionEvent(group, child), type: 'charge.refunded'}).disposition, 'ignored');
  const otherFlow = sessionEvent(group, child);
  otherFlow.data.object.metadata = {soldkicks_flow: 'ordinary-buy-now-direct-v1'};
  assert.equal(classifyOrderGroupWebhookEvent(TEST_ENV, group, otherFlow).disposition, 'ignored');
  // NY-blocked child can never be paid via webhook.
  const nyGroup = plan({shipTo: shipTo('NY', '10001')});
  assert.equal(classifyOrderGroupWebhookEvent(TEST_ENV, nyGroup,
    sessionEvent(nyGroup, nyGroup.children[0])).reason, 'child_blocked_ny');
});

test('outcome writer executes only through the open gate', async () => {
  const group = plan();
  const state = createOrderGroupWebhookState(group);
  const applied = applyOrderGroupWebhook(state, TEST_ENV, sessionEvent(group, group.children[0]), NOW);
  let touched = false;
  const client = {rpc: async () => {
    touched = true;
    return {data: {group_id: GROUP, applied: true, duplicate: false,
      needs_reconciliation: false, state: 'partially_paid', livemode: false}, error: null};
  }};
  await assert.rejects(
    executeOrderGroupOutcomeWrite(client,
      {ORDER_GROUP_CHECKOUT_ENABLED: 'test', STRIPE_MODE: 'test', VERCEL_ENV: 'production'},
      applied.rpcCall),
    /closed/,
  );
  assert.equal(touched, false);
  const result = await executeOrderGroupOutcomeWrite(client, TEST_ENV, applied.rpcCall);
  assert.equal(result.applied, true);
  assert.equal(result.state, 'partially_paid');
});

// --- Progress view model -----------------------------------------------------

test('progress is honest before, during, and after the reservation TTL', () => {
  const group = plan();
  const fresh = orderGroupProgress(group, NOW);
  assert.match(fresh.headline, /2 separate payments to make/);
  assert.equal(fresh.percentPaid, 0);
  assert.equal(fresh.remainingCents, 1500);
  assert.equal(fresh.rows[0].isNext, true);
  assert.equal(fresh.disclosure, group.disclosure);

  const lapsed = orderGroupProgress(group, group.expiresAt);
  assert.equal(lapsed.reservationExpired, true);
  assert.ok(lapsed.rows.every((row) => row.status === 'expired' && !row.payable && !row.retryable));
  assert.equal(lapsed.remainingCents, 0);
  assert.equal(lapsed.headline, 'Nothing was charged');

  const ny = orderGroupProgress(plan({shipTo: shipTo('NY', '10001')}), NOW);
  assert.equal(ny.blockedCount, 2);
  assert.match(ny.disclosure, /Nothing will be charged/);
});

// --- SQL candidates (disposable rehearsal only; nothing applied) -------------

test('RPC SQL candidate stays dormant: no grants, livemode refused', async () => {
  const sql = await readFile(new URL(
    '../supabase/release-candidates/soldkicks-phase12-order-group-rpcs.sql', import.meta.url), 'utf8');
  assert.match(sql, /NOT APPLIED/);
  assert.doesNotMatch(sql, /grant\s+(execute|select|insert|update|delete|all)/i);
  assert.match(sql, /order_group_live_not_authorized/);
  assert.match(sql, /order_group_intake_closed/);
  assert.match(sql, /pg_advisory_xact_lock/);
  assert.match(sql, /reconciliation_required/);
});

test('SQL rehearsal: reserve, replay, conflict, NY, fan-in, reconciliation', async () => {
  const base = await readFile(new URL(
    '../supabase/release-candidates/soldkicks-phase12-order-groups.sql', import.meta.url), 'utf8');
  const rpcs = await readFile(new URL(
    '../supabase/release-candidates/soldkicks-phase12-order-group-rpcs.sql', import.meta.url), 'utf8');
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(base);
    await db.exec(rpcs);
    const reserve = async (group, ship = shipTo()) => {
      const {args} = buildOrderGroupReservationRpc(TEST_ENV, group, ship);
      const {rows} = await db.query(
        `select soldkicks_phase12_order_groups.phase12_order_group_reserve(
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) as result`,
        [args.p_group_id, args.p_buyer_id, args.p_flow, args.p_livemode, args.p_currency,
          args.p_disclosure, args.p_ship_state, args.p_ship_postal_code, args.p_ship_country,
          args.p_ttl_seconds, JSON.stringify(args.p_children)]);
      return rows[0].result;
    };
    const group = plan();
    // Intake defaults closed.
    await assert.rejects(reserve(group), /order_group_intake_closed/);
    // Disposable rehearsal only: open intake inside this throwaway database.
    await db.exec('update soldkicks_phase12_order_groups.controls set intake_open = true');
    const reserved = await reserve(group);
    assert.equal(reserved.duplicate, false);
    assert.equal(reserved.state, 'paying');
    assert.equal(reserved.livemode, false);
    assert.equal((await reserve(plan())).duplicate, true);

    // Competing group for the same listing conflicts atomically.
    await assert.rejects(reserve(plan({groupId: GROUP_2})), /order_group_listing_conflict/);
    const {rows: groups} = await db.query(
      'select count(*)::int as n from soldkicks_phase12_order_groups.groups');
    assert.equal(groups[0].n, 1);

    // NY ship-to is refused in SQL even if a caller bypasses the JS builder.
    const {args} = buildOrderGroupReservationRpc(TEST_ENV, plan({groupId: GROUP_2}), shipTo());
    await assert.rejects(db.query(
      `select soldkicks_phase12_order_groups.phase12_order_group_reserve(
         $1,$2,$3,$4,$5,$6,'NY','10001',$7,$8,$9::jsonb)`,
      [args.p_group_id, args.p_buyer_id, args.p_flow, false, 'usd', args.p_disclosure,
        'US', 1800, JSON.stringify(args.p_children)]),
    /order_group_ny_excluded/);

    // Webhook fan-in writer: paid child, duplicate event replay, partial.
    const outcome = async (child, outcomeName, eventId) => {
      const {rows} = await db.query(
        `select soldkicks_phase12_order_groups.phase12_order_group_apply_outcome(
           $1,$2,$3,$4,$5,$6,$7,$8,false) as result`,
        [GROUP, child.childKey, child.sellerId, outcomeName, eventId,
          'cs_test_session1', 'pi_child1', 'ch_child1']);
      return rows[0].result;
    };
    const paid = await outcome(group.children[0], 'paid', 'evt_sql1');
    assert.equal(paid.applied, true);
    assert.equal(paid.state, 'partially_paid');
    const replay = await outcome(group.children[0], 'paid', 'evt_sql1');
    assert.equal(replay.duplicate, true);
    assert.equal(replay.applied, false);

    // Expire the group clock; a late paid for the sibling reconciles only.
    await db.exec(`update soldkicks_phase12_order_groups.groups
      set created_at = clock_timestamp() - interval '1860 seconds',
          expires_at = clock_timestamp() - interval '60 seconds'
      where id = '${GROUP}'`);
    const late = await outcome(group.children[1], 'paid', 'evt_sql2');
    assert.equal(late.applied, false);
    assert.equal(late.needs_reconciliation, true);
    const {rows: children} = await db.query(
      `select status from soldkicks_phase12_order_groups.children
        where group_id = '${GROUP}' order by child_index`);
    assert.deepEqual(children.map((row) => row.status), ['paid', 'reserved']);
    const {rows: events} = await db.query(
      `select outcome from soldkicks_phase12_order_groups.events order by id`);
    assert.deepEqual(events.map((row) => row.outcome), ['paid', 'reconciliation_required']);
  } finally {
    await db.close();
  }
});
