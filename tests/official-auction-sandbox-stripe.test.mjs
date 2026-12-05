import assert from 'node:assert/strict';
import { test } from 'node:test';
import { officialAuctionSandboxStripe, OfficialSandboxUnverifiedHold } from '../src/lib/official-auction-sandbox-stripe.ts';

import {sandboxOfficialBidEligible,sandboxOfficialClosePlan,sandboxOfficialHoldMatches} from '../src/lib/official-auction-sandbox-policy.ts';

const start = Date.parse('2027-01-01T00:00:00Z');
const closeAtMs = start + 300_000;
const scope = {
  official: true, listingId: 'a0000000-0000-0000-0000-000000000001', auctionId: 'a0000000-0000-0000-0000-000000000002',
  authorizationId: 'a0000000-0000-0000-0000-000000000003', amountCents: 5000, customerId: 'cus_Fixture',
  paymentMethodId: 'pm_Fixture', closeAtMs, firstAttemptAtMs: start,
};
const config = { VERCEL_ENV: 'preview', OFFICIAL_AUCTION_SANDBOX: 'enabled',
  OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY: ['sk','test','fakeSandboxFixture'].join('_'),
  OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM: 'acct_Fixture' };
const intentId = 'pi_Fixture';

function fixture(candidateScope=scope,intentId='pi_Fixture') {
  let timestamp = start;
  const calls = [];
  let intent;
  const controls = { account: 'acct_Fixture', captureBeforeMs: closeAtMs + 3_600_000, mode: false, pmMode: false, balanceMode: false, balanceError: false };
  const sdk = {
    accounts: { retrieve: async (...args) => { calls.push(['account', ...args]); return { id: controls.account }; } },
    balance: { retrieve: async () => {
      calls.push(['balance']);
      if(controls.balanceError)throw new Error('provider credential detail');
      return {livemode:controls.balanceMode};
    } },
    paymentMethods: { retrieve: async key => ({ id: key, livemode: controls.pmMode, type: 'card', customer: candidateScope.customerId }) },
    paymentIntents: {
      async create(args, options) {
        calls.push(['create',args,options]);
        intent = { ...args, id: intentId, livemode: controls.mode, capture_method: 'manual', payment_method_types: ['card'],
          status: 'requires_capture', amount_capturable: args.amount, amount_received: 0,
          latest_charge: { payment_intent: intentId, currency: 'usd', amount: args.amount, livemode: false,
            captured: false, amount_captured: 0, paid: true, status: 'succeeded', disputed: false, refunded: false,
            amount_refunded: 0, payment_method_details: { type: 'card', card: { capture_before: controls.captureBeforeMs / 1000 } } } };
        return intent;
      },
      async retrieve(i, params) { calls.push(['retrieve',i,params]); return intent; },
      async capture(i,args,opts) {
        calls.push(['capture',i,args,opts]);
        intent = { ...intent, status: 'succeeded', amount_capturable: 0, amount_received: args.amount_to_capture,
          latest_charge: { ...intent.latest_charge, captured: true, amount_captured: args.amount_to_capture } };
        return intent;
      },
      async cancel(i,args,opts) {
        calls.push(['cancel',i,args,opts]);
        intent = { ...intent, status: 'canceled', amount_capturable: 0 };
        return intent;
      },
    },
  };
  const api = officialAuctionSandboxStripe(config, key => { assert.equal(key,config.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY); return sdk; }, () => timestamp);
  return { api, calls, controls, setNow: value => { timestamp = value; }, mutate: patch => { intent = { ...intent, ...patch }; } };
}

test('preview opt-in and dedicated test key are checked before any SDK creation', () => {
  for (const env of [{}, {...config, VERCEL_ENV:'production'}, {...config, OFFICIAL_AUCTION_SANDBOX:undefined},
    {...config, OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:['sk','live','fakeFixture'].join('_')}, {...config, OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:'bad'}]) {
    assert.throws(() => officialAuctionSandboxStripe(env, () => assert.fail('created provider')), /disabled/);
  }
});

test('refuses authorize, capture or cancel if Stripe test mode is not verified', async () => {
  const f = fixture();
  for(const mode of [true,undefined]){
    f.controls.balanceMode=mode;
    await assert.rejects(f.api.authorize(scope), /Wrong Official Auction Sandbox account or mode/);
  }
  f.controls.balanceMode=false;f.controls.balanceError=true;
  await assert.rejects(f.api.authorize(scope), {message:'Wrong Official Auction Sandbox account or mode.'});
  assert.equal(f.calls.filter(c=>c[0]==='create').length,0);
  f.controls.balanceError=false;
  await f.api.authorize(scope);
  f.controls.balanceMode=true;
  await assert.rejects(f.api.cancel(scope,intentId), /Wrong Official Auction Sandbox account or mode/);
  f.setNow(closeAtMs);
  await assert.rejects(f.api.capture(scope,intentId), /Wrong Official Auction Sandbox account or mode/);
  assert.equal(f.calls.filter(c=>c[0]==='create').length,1);
  assert.equal(f.calls.some(c=>c[0]==='capture'||c[0]==='cancel'),false);
});

test('verifies platform account, Sandbox card, intent, sufficient hold, and pinned platform-only parameters', async () => {
  const f = fixture();
  await assert.rejects(f.api.authorize({...scope, official:false}), /Invalid/);
  f.controls.account='acct_Wrong';
  await assert.rejects(f.api.authorize(scope), /Wrong/);
  f.controls.account='acct_Fixture';
  f.controls.pmMode=true;
  await assert.rejects(f.api.authorize(scope), /not attached/);
  assert.equal(f.calls.some(c=>c[0]==='create'), false);
  f.controls.pmMode=false;
  f.controls.mode=true;
  await assert.rejects(f.api.authorize(scope), /does not match/);
  f.controls.mode=false;
  f.controls.captureBeforeMs -= 1000;
  await assert.rejects(f.api.authorize(scope), e => e instanceof OfficialSandboxUnverifiedHold && e.intentId === intentId);
  f.controls.captureBeforeMs += 1000;
  const final = await f.api.authorize(scope);
  assert.deepEqual(final, { intentId, captureBeforeMs:f.controls.captureBeforeMs });
  const [,,options] = f.calls.find(c=>c[0]==='create');
  const [,args] = f.calls.find(c=>c[0]==='create');
  assert.equal(args.capture_method,'manual');
  assert.deepEqual(args.allowed_payment_method_types,['card']);
  assert.equal(args.amount, 5000);
  assert.equal(args.transfer_data,undefined);
  assert.equal(args.application_fee_amount,undefined);
  assert.equal(args.on_behalf_of,undefined);
  assert.equal(args.metadata.soldkicks_auction_id, scope.auctionId);
  assert.ok(f.calls.filter(c=>c[0]==='create').every(c=>c[2].idempotencyKey === options.idempotencyKey));
});

test('rejects premature and unbound capture, validates full winning capture and replays without a new write', async () => {
  const f = fixture();
  await f.api.authorize(scope);
  await assert.rejects(f.api.capture(scope,intentId), /before close/);
  f.setNow(closeAtMs);
  await assert.rejects(f.api.capture({...scope,amountCents:4000},intentId), /does not match/);
  await assert.rejects(f.api.capture({...scope,auctionId:scope.listingId},intentId), /does not match/);
  assert.deepEqual(await f.api.capture(scope,intentId), { intentId, amountCents:5000 });
  assert.deepEqual(await f.api.capture(scope,intentId), { intentId, amountCents:5000 });
  await assert.rejects(f.api.cancel(scope,intentId), /cannot be canceled/);
  const writes=f.calls.filter(c=>c[0]==='capture');
  assert.equal(writes.length,1);
  assert.equal(writes[0][2].amount_to_capture,5000);
  assert.match(writes[0][3].idempotencyKey, /_capture$/);
});

test('outbid cancellation targets the bound authorization and is replay-safe, closed auctions cannot reauthorize', async () => {
  const f = fixture();
  await f.api.authorize(scope);
  assert.deepEqual(await f.api.cancel(scope,intentId),{intentId});
  assert.deepEqual(await f.api.cancel(scope,intentId),{intentId});
  const writes=f.calls.filter(c=>c[0]==='cancel');
  assert.equal(writes.length,1);
  assert.match(writes[0][3].idempotencyKey, /_cancel$/);
  f.setNow(closeAtMs);
  await assert.rejects(f.api.authorize(scope), /outside its safe window/);
  await assert.rejects(f.api.capture(scope,intentId), /not verified/);
  assert.equal(f.calls.some(c=>c[0]==='capture'),false);
});

test('combined fixture accepts cross-checked bids then cancels the loser and captures one funded winner', async () => {
  const second={...scope,authorizationId:'a0000000-0000-0000-0000-000000000004',amountCents:5500,
    customerId:'cus_Second',paymentMethodId:'pm_Second'};
  const round={id:scope.auctionId,sellerId:'platform-admin',mode:'timed',startsAt:start,endsAt:closeAtMs,
    openingCents:5000,incrementCents:500,livemode:false};
  const firstBid={authenticated:true,hasUsAddress:true,agreedToWinnerCharge:true,bidderId:'first',cents:scope.amountCents};
  const secondBid={...firstBid,bidderId:'second',cents:second.amountCents};
  const one=fixture(scope,'pi_First');
  const two=fixture(second,'pi_Second');
  const asHold=(payload, bid)=>({intentId:payload.intentId,captureBefore:payload.captureBeforeMs,
    bidderId:bid.bidderId,cents:bid.cents,roundId:round.id,livemode:false,
    state:'requires_capture',currency:'usd',captureMethod:'manual'});
  assert.equal(sandboxOfficialBidEligible(round,firstBid,start,null,[]),true);
  const first=asHold(await one.api.authorize(scope),firstBid);
  assert.equal(sandboxOfficialHoldMatches(round,firstBid,first,start),true);
  assert.equal(sandboxOfficialBidEligible(round,secondBid,start,first,[first]),true);
  const winner=asHold(await two.api.authorize(second),secondBid);
  assert.equal(sandboxOfficialHoldMatches(round,secondBid,winner,start),true);
  const plan=sandboxOfficialClosePlan(round,closeAtMs,winner,[first,winner]);
  assert.deepEqual(plan,{capture:{intentId:'pi_Second',cents:5500},release:['pi_First']});
  one.setNow(closeAtMs);two.setNow(closeAtMs);
  const cancel=()=>one.api.cancel(scope,plan.release[0]);
  const capture=()=>two.api.capture(second,plan.capture.intentId);
  await cancel();await cancel();
  assert.deepEqual(await capture(),{intentId:'pi_Second',amountCents:5500});
  await capture();
  assert.equal(one.calls.filter(c=>c[0]==='cancel').length,1);
  assert.equal(one.calls.filter(c=>c[0]==='capture').length,0);
  assert.equal(two.calls.filter(c=>c[0]==='capture').length,1);
});
