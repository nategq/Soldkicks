import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {checkoutRoute} from '../src/lib/official-checkout-policy.ts';
import {checkPilotStripeRecipient} from '../src/lib/us-seller-pilot-readiness.ts';

test('no global Stripe flag enables the legacy marketplace or disables the launch guard', () => {
  for (const mode of ['test', 'live', '', undefined]) {
    const production = {VERCEL_ENV: 'production', STRIPE_MODE: mode, OFFICIAL_LIVE_CHECKOUT_ENABLED: 'true'};
    const env = {...process.env, ...production};
    if (mode === undefined) delete env.STRIPE_MODE;
    assert.equal(spawnSync(process.execPath, ['scripts/stripe-production-boundary.mjs'], {env}).status, mode === 'test' ? 0 : 1);
    for (const listing_type of ['buy_now', 'live_auction', 'timed_auction']) {
      assert.equal(checkoutRoute(production, {is_official: false, listing_type}), 'preview');
    }
    assert.equal(checkoutRoute(production, {is_official: true, listing_type: 'buy_now'}), mode === 'test' ? 'official-live' : 'preview');
  }
  assert.equal(checkoutRoute({VERCEL_ENV: 'preview', STRIPE_MODE: 'live'}, {is_official: false, listing_type: 'buy_now'}), 'preview');
  assert.equal(checkoutRoute({VERCEL_ENV: 'preview', STRIPE_MODE: 'test'}, {is_official: false, listing_type: 'buy_now'}), 'configured');
});

const platform = {id:'acct_Platform', country:'US', charges_enabled:true, payouts_enabled:true};
const ready = {id:'acct_Seller', country:'US', payouts_enabled:true, details_submitted:true, capabilities:{transfers:'active'}};
const manual = {payments:{payouts:{schedule:{interval:'manual'}}}};
function reader({parent = platform, accounts = [ready], settings = manual} = {}) {
  const calls = [];
  return {
    calls,
    platform: async () => { calls.push('platform'); return parent; },
    connectedAccounts: async function* () { calls.push('list'); yield* accounts; },
    payoutSettings: async id => { calls.push(id); return settings; },
  };
}
const check = fx => checkPilotStripeRecipient(fx, platform.id, ready.id);

test('readiness requires the selected live US account under the platform plus manual payouts', async () => {
  const positive = reader({accounts:[{...ready,id:'acct_Other'},ready]});
  assert.equal(await check(positive), 'recipient_verified');
  assert.deepEqual(positive.calls, ['platform','list',ready.id]);
  assert.equal(await check(reader({accounts:[]})), 'recipient_not_connected');
  assert.equal(await check(reader({accounts:[{...ready,country:'CA'}]})), 'recipient_outside_us');
  assert.equal(await check(reader({settings:{payments:{payouts:{schedule:{interval:'daily'}}}}})), 'manual_payout_schedule_unverified');
  assert.equal(await check(reader({settings:{}})), 'manual_payout_schedule_unverified');
  const wrong = reader({parent:{...platform,id:'acct_Wrong'}});
  assert.equal(await check(wrong), 'wrong_or_inactive_platform');
  assert.deepEqual(wrong.calls, ['platform']);
  const same = reader();
  assert.equal(await checkPilotStripeRecipient(same, platform.id, platform.id), 'invalid_candidate');
  assert.deepEqual(same.calls, []);
});

test('restricted or unfinished sellers stop before payout schedule access', async () => {
  for (const patch of [
    {payouts_enabled:false}, {details_submitted:false}, {capabilities:{transfers:'pending'}},
    {requirements:{past_due:['business_profile.url']}}, {requirements:{disabled_reason:'rejected.other'}},
  ]) {
    const fx = reader({accounts:[{...ready,...patch}]});
    assert.equal(await check(fx), 'recipient_not_ready');
    assert.deepEqual(fx.calls, ['platform','list']);
  }
  const fx = reader();
  fx.payoutSettings = async () => { throw new Error('permission denied'); };
  await assert.rejects(check(fx), /permission denied/);
});
