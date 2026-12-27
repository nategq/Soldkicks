import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  broadcastHostEntry, publicBroadcastEntryActive,
} from '../src/lib/broadcast-host-entry.mjs';
import {
  OrderGroupCheckoutError, runOrderGroupCheckout,
} from '../src/lib/order-group-checkout.mjs';
import {
  marketplaceServerSearchEnabled, marketplaceServerSearchReadiness,
} from '../src/lib/homepage-brand-links.mjs';
import {dmBlockPayload, normalizeDmThreads} from '../src/lib/community-dm.mjs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const readySeller = {
  emailConfirmed: true, sellerAgreementAccepted: true,
  stripeChargesEnabled: true, stripePayoutsEnabled: true,
  stripeRequirementsDue: false, suspended: false, banned: false,
};
const openEnv = {
  VERCEL_ENV: 'production', STRIPE_MODE: 'live',
  SOLDKICKS_PUBLIC_SELLER_BROADCAST: 'enabled',
};

// --- Broadcast host entry: pilot pinning replaced only behind the gate ---

test('host entry stays pilot-pinned while the public gate is closed', () => {
  assert.deepEqual(broadcastHostEntry({}, readySeller), {mode: 'pilot'});
  assert.deepEqual(
    broadcastHostEntry({VERCEL_ENV: 'production', STRIPE_MODE: 'live'}, null),
    {mode: 'pilot'});
  assert.equal(publicBroadcastEntryActive({}), false);
});

test('host entry uses broadcastEligibility once the public gate opens', () => {
  const ok = broadcastHostEntry(openEnv, readySeller);
  assert.equal(ok.mode, 'public');
  assert.equal(ok.eligibility.eligible, true);
  for (const change of [
    {emailConfirmed: false}, {sellerAgreementAccepted: false},
    {stripeChargesEnabled: false}, {suspended: true}, {banned: true},
  ]) {
    const entry = broadcastHostEntry(openEnv, {...readySeller, ...change});
    assert.equal(entry.mode, 'public');
    assert.equal(entry.eligibility.eligible, false, JSON.stringify(change));
    assert.ok(entry.eligibility.reason && entry.eligibility.nextStep);
  }
  assert.equal(broadcastHostEntry(openEnv, null).eligibility.eligible, false);
});

test('emergency stop overrides pilot pinning and eligibility', () => {
  const env = {SOLDKICKS_BROADCAST_EMERGENCY_STOP: 'enabled'};
  assert.equal(publicBroadcastEntryActive(env), true);
  const entry = broadcastHostEntry(env, readySeller);
  assert.equal(entry.mode, 'public');
  assert.equal(entry.eligibility.eligible, false);
  assert.match(entry.eligibility.reason, /temporarily paused/);
  assert.equal(broadcastHostEntry(env, null).eligibility.eligible, false);
});

test('studio, rooms and stream-token wire the gated host entry', () => {
  const studio = read('src/app/sell/studio/page.tsx');
  assert.match(studio, /publicBroadcastEntryActive\(process\.env\)/);
  assert.match(studio, /if\(!publicEntry&&user\.email_confirmed_at/);
  assert.match(studio, /broadcastHostEntry\(process\.env/);
  const rooms = read('src/app/api/rooms/route.ts');
  assert.match(rooms, /broadcast-host-server'\).*assertPublicBroadcastHost/s);
  assert.match(rooms, /!publicHost&&payload\.action!=='end'/);
  const token = read('src/app/api/stream-token/route.ts');
  assert.match(token, /assertPublicBroadcastHost\(user\)/);
  assert.match(token, /publicHost\?'legacy':await readHostedLivePilotCameraRole/);
});

test('host moderation / report-block UI is fed from the double gate', () => {
  assert.match(read('src/app/live/[streamId]/page.tsx'),
    /communityPhase12FeatureEnabled\('liveModeration'\)/);
  assert.match(read('src/app/live/[streamId]/room.tsx'),
    /phase12ModerationEnabled=\{liveModerationEnabled\}/);
  assert.match(read('src/app/sell/studio/page.tsx'),
    /liveModerationEnabled=\{communityPhase12FeatureEnabled\('liveModeration'\)\}/);
  assert.match(read('src/app/sell/studio/studio.tsx'),
    /phase12ModerationEnabled=\{liveModerationEnabled\}/);
  // Default remains off in the component itself.
  assert.match(read('src/components/LiveChat.tsx'),
    /phase12ModerationEnabled=false/);
});

// --- Order-group checkout route core ---

const testEnv = {ORDER_GROUP_CHECKOUT_ENABLED: 'test', STRIPE_MODE: 'test'};
const buyer = uuid(1), sellerA = uuid(2), sellerB = uuid(3);
const listingA = uuid(11), listingB = uuid(12), groupId = uuid(21);
const shipTo = {name: 'Test Buyer', address: {
  line1: '1 Main St', city: 'Newark', state: 'NJ', postal_code: '07101', country: 'US'}};
const input = {groupId, items: [{listingId: listingA}, {listingId: listingB}], shipTo};
const rows = [
  {listingId: listingA, sellerId: sellerA, destination: 'acct_a1',
    unitPriceCents: 10000, title: 'Nike Dunk', available: true},
  {listingId: listingB, sellerId: sellerB, destination: 'acct_b1',
    unitPriceCents: 5000, title: 'Jordan 1', available: true},
];
function deps(overrides = {}) {
  const calls = {load: 0, reserve: 0, session: 0};
  return {
    calls,
    loadItems: async () => { calls.load += 1; return rows; },
    reserve: async () => { calls.reserve += 1; return {duplicate: false}; },
    createSession: async () => {
      calls.session += 1;
      return {url: 'https://checkout.stripe.com/c/pay/cs_test_x'};
    },
    ...overrides,
  };
}
const run = (env, d, inp = input) => runOrderGroupCheckout({
  env, buyerId: buyer, input: inp, now: 1_700_000_000_000,
  origin: 'https://preview.example.com', ...d,
});

test('order-group checkout is 404 with zero I/O while the gate is closed', async () => {
  for (const env of [{}, {ORDER_GROUP_CHECKOUT_ENABLED: 'live', STRIPE_MODE: 'live'},
    {...testEnv, VERCEL_ENV: 'production'}]) {
    const d = deps();
    await assert.rejects(run(env, d),
      (e) => e instanceof OrderGroupCheckoutError && e.status === 404);
    assert.deepEqual(d.calls, {load: 0, reserve: 0, session: 0});
  }
});

test('order-group checkout reserves first, then creates only the first session', async () => {
  const order = [];
  const d = deps({
    reserve: async (group) => { order.push('reserve'); assert.equal(group.livemode, false); return {}; },
    createSession: async (checkout) => {
      order.push('session');
      assert.match(checkout.stripeAccount, /^acct_/);
      assert.equal('transfer_data' in checkout.params.payment_intent_data, false);
      assert.ok(checkout.params.payment_intent_data.application_fee_amount > 0);
      return {url: 'https://checkout.stripe.com/c/pay/cs_test_x'};
    },
  });
  const result = await run(testEnv, d);
  assert.deepEqual(order, ['reserve', 'session']);
  assert.equal(result.livemode, false);
  assert.equal(result.paymentCount, 2);
  assert.equal(result.totalCents, 15000);
  assert.match(result.disclosure, /2 separate payments/);
  assert.equal(result.children.length, 2);
  assert.equal(result.checkout.totalCents, result.children[0].totalCents);
});

test('NY ship-to refuses the whole group before reservation', async () => {
  const d = deps();
  await assert.rejects(
    run(testEnv, d, {...input, shipTo: {address: {...shipTo.address, state: 'NY', postal_code: '10001'}}}),
    (e) => e.status === 409 && /New York/.test(e.message));
  assert.equal(d.calls.reserve, 0);
  assert.equal(d.calls.session, 0);
});

test('closed intake / unmounted SQL creates no Stripe session', async () => {
  for (const message of ['order_group_intake_closed',
    'function phase12_order_group_reserve does not exist']) {
    const d = deps({reserve: async () => { throw new Error(message); }});
    await assert.rejects(run(testEnv, d),
      (e) => e.status === 503 && /not open yet/.test(e.message));
    assert.equal(d.calls.session, 0);
  }
});

test('unavailable, own-listing, unready seller and quantity>1 refuse early', async () => {
  const cases = [
    {loadItems: async () => rows.map((r, i) => i ? r : {...r, available: false})},
    {loadItems: async () => rows.map((r, i) => i ? r : {...r, sellerId: buyer})},
    {loadItems: async () => rows.map((r, i) => i ? r : {...r, destination: null})},
  ];
  for (const overrides of cases) {
    const d = deps(overrides);
    await assert.rejects(run(testEnv, d), (e) => e.status === 409);
    assert.equal(d.calls.reserve, 0);
  }
  const d = deps();
  await assert.rejects(
    run(testEnv, d, {...input, items: [{listingId: listingA, quantity: 2}]}),
    (e) => e.status === 400);
  assert.equal(d.calls.load, 0);
});

test('session failure after reservation is retryable with the same group id', async () => {
  const d = deps({createSession: async () => { throw new Error('stripe down'); }});
  await assert.rejects(run(testEnv, d),
    (e) => e.status === 503 && e.retryable === true && e.groupId === groupId);
});

test('order-group route checks the gate before parsing or I/O', () => {
  const route = read('src/app/api/order-group/checkout/route.ts');
  const gateAt = route.indexOf('orderGroupCheckoutGate(process.env).open');
  assert.ok(gateAt > -1 && gateAt < route.indexOf('schema.parse'));
  assert.match(route, /livemode',false/);
  assert.match(read('src/lib/marketplace-access-policy.ts'), /'\/api\/order-group'/);
});

// --- serverSearch readiness double gate ---

test('server search needs the flag and the mounted-SQL acknowledgement', () => {
  assert.deepEqual(marketplaceServerSearchReadiness({}).reasons,
    ['server_search_not_enabled', 'search_sql_not_mounted']);
  assert.equal(marketplaceServerSearchEnabled(
    {SOLDKICKS_MARKETPLACE_SERVER_SEARCH: 'enabled'}), false);
  assert.equal(marketplaceServerSearchEnabled(
    {SOLDKICKS_MARKETPLACE_SEARCH_SQL: 'applied'}), false);
  assert.equal(marketplaceServerSearchEnabled({
    SOLDKICKS_MARKETPLACE_SERVER_SEARCH: 'enabled',
    SOLDKICKS_MARKETPLACE_SEARCH_SQL: 'applied',
  }), true);
});

// --- DM polish ---

test('DM block payload matches the legacy community block action', () => {
  assert.deepEqual(dmBlockPayload(uuid(5), true),
    {action: 'block', userId: uuid(5), active: true});
  assert.equal(dmBlockPayload('nope', true), null);
  assert.equal(dmBlockPayload(uuid(5), 'yes'), null);
  assert.match(read('src/components/CommunityPhase12.tsx'), /blockThreadMember/);
});

test('DM inbox sorts unread first and blocked last', () => {
  const threads = normalizeDmThreads({threads: [
    {id: uuid(31), other: {id: uuid(41), username: 'read-new'},
      lastBody: 'hi', lastMessageAt: '2026-12-27T10:00:00Z', unreadCount: 0},
    {id: uuid(32), other: {id: uuid(42), username: 'unread-old'},
      lastBody: 'hi', lastMessageAt: '2026-12-26T10:00:00Z', unreadCount: 2},
    {id: uuid(33), other: {id: uuid(43), username: 'blocked'},
      lastBody: 'hi', lastMessageAt: '2026-12-27T11:00:00Z', unreadCount: 5, blocked: true},
  ]});
  assert.deepEqual(threads.map((t) => t.other.username),
    ['unread-old', 'read-new', 'blocked']);
});

// --- Mobile overflow containment ---

test('mobile overflow containment is present without layout changes', () => {
  const css = read('src/app/mobile-overflow.css');
  assert.match(css, /html, body \{ overflow-x: clip; \}/);
  assert.match(css, /img, svg, canvas \{ max-width: 100%; \}/);
  assert.match(read('src/app/layout.tsx'), /mobile-overflow\.css/);
  // Approved globals.css baseline untouched; Knicks orange preserved there.
  assert.match(read('src/app/globals.css'), /#F58426/);
});
