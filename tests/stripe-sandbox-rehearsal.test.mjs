import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {feeCents,intentLiveState,rehearsalConfig,restartEligible} from '../scripts/stripe-sandbox-rehearsal.mjs';
import {directFirst} from '../src/lib/checkout-routing.ts';

test('rehearsal refuses live keys and requires a sandbox seller',()=>{
  assert.throws(()=>rehearsalConfig({STRIPE_TEST_SECRET_KEY:'sk_live_x',STRIPE_TEST_SELLER_ACCOUNT:'acct_1'}),/REFUSED: live/);
  assert.throws(()=>rehearsalConfig({STRIPE_TEST_SECRET_KEY:'rk_live_x',STRIPE_TEST_SELLER_ACCOUNT:'acct_1'}),/REFUSED: live/);
  assert.throws(()=>rehearsalConfig({}),/STRIPE_TEST_SECRET_KEY/);
  assert.throws(()=>rehearsalConfig({STRIPE_TEST_SECRET_KEY:'sk_test_x'}),/STRIPE_TEST_SELLER_ACCOUNT/);
  assert.deepEqual(rehearsalConfig({STRIPE_TEST_SECRET_KEY:'sk_test_x',STRIPE_TEST_SELLER_ACCOUNT:'acct_1'}),
    {key:'sk_test_x',seller:'acct_1'});
  assert.equal(feeCents(10000),700);
});

test('five-state mapping: pending is processing, never paid; restart only on definitive failure',()=>{
  assert.equal(intentLiveState({status:'succeeded'}),'paid');
  assert.equal(intentLiveState({status:'processing'}),'processing');
  assert.equal(intentLiveState({status:'requires_payment_method'}),'processing');
  assert.equal(intentLiveState({status:'requires_payment_method',last_payment_error:{code:'card_declined'}}),'declined');
  assert.equal(intentLiveState({status:'requires_action'}),'needs_action');
  assert.equal(intentLiveState({status:'canceled'}),'canceled');
  for(const s of ['declined','needs_action','canceled'])assert.equal(restartEligible(s),true);
  for(const s of ['paid','processing'])assert.equal(restartEligible(s),false);
});

test('directFirst tries seller context, falls back only on resource_missing, keeps winning context',async()=>{
  const seen=[];
  const hit=await directFirst('acct_seller',async options=>{seen.push(options);return 'seller-object';});
  assert.deepEqual(hit,{value:'seller-object',options:{stripeAccount:'acct_seller'}});
  const legacy=await directFirst('acct_seller',async options=>{
    seen.push(options);
    if(options)throw Object.assign(new Error('missing'),{code:'resource_missing'});
    return 'platform-object';
  });
  assert.deepEqual(legacy,{value:'platform-object',options:undefined});
  await assert.rejects(directFirst('acct_seller',async()=>{
    throw Object.assign(new Error('denied'),{code:'permission_error'});
  }),/denied/);
  const official=await directFirst(undefined,async options=>{assert.equal(options,undefined);return 'official';});
  assert.equal(official.value,'official');
});

test('direct-charge objects are read in seller context: recovery, receipt, admin, webhook',()=>{
  const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
  const recovery=read('src/app/api/live-payment-recovery/route.ts');
  assert.match(recovery,/directFirst\(order\.stripe_account_id/);
  assert.match(recovery,/checkout\.sessions\.expire\(session\.id,\{\},sessionOptions\)/);
  const receipt=read('src/app/orders/[id]/receipt/route.ts');
  assert.match(receipt,/checkoutStripeAccount\(\{is_official:data\.is_official/);
  assert.match(receipt,/directFirst\(sellerAccount/);
  const admin=read('src/app/admin/page.tsx');
  assert.match(admin,/directFirst\(checkoutStripeAccount/);
  const webhook=read('src/app/api/webhooks/stripe/route.ts');
  // Connect-scoped direct refund events must not fall into the platform
  // official-payment lookup (resource_missing -> endless Stripe retries).
  assert.match(webhook,/!event\.account && \(event\.type==='charge\.refunded'/);
});
