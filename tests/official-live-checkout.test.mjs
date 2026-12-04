import assert from 'node:assert/strict';
import test from 'node:test';
import {checkoutRoute,officialLiveCheckoutEnabled,orderStripeMode,matchesOfficialLiveOrder} from '../src/lib/official-checkout-policy.ts';
import {stripeApiKey} from '../src/lib/stripe-environment.ts';
import {checkoutPaymentData,refundPaymentData} from '../src/lib/checkout-routing.ts';

const production={VERCEL_ENV:'production',STRIPE_MODE:'test'};
const enabled={...production,OFFICIAL_LIVE_CHECKOUT_ENABLED:'true'};
const official={is_official:true,listing_type:'buy_now'};
test('only explicitly enabled production Official fixed price inventory can use live checkout',()=>{
  assert.equal(checkoutRoute(enabled,official),'official-live');
  assert.equal(checkoutRoute(enabled,{...official,is_official:false,is_dropship:true}),'preview');
  assert.equal(checkoutRoute(enabled,{...official,listing_type:'timed_auction'}),'unavailable');
  assert.equal(checkoutRoute(enabled,official,'room'),'unavailable');
  assert.equal(checkoutRoute(enabled,null),'unavailable');
  assert.equal(checkoutRoute(production,official),'preview');
  assert.equal(checkoutRoute({...enabled,VERCEL_ENV:'preview'},official),'preview');
  assert.equal(checkoutRoute({...enabled,VERCEL_ENV:'preview',OFFICIAL_CHECKOUT_ENABLED:'true'},official),'configured');
  assert.equal(officialLiveCheckoutEnabled({...enabled,STRIPE_MODE:'live'}),false);
});
test('official mode never borrows sandbox credentials or performs connected transfers',()=>{
  assert.equal(stripeApiKey({...enabled,STRIPE_LIVE_SECRET_KEY:'rk_live_example'},true),'rk_live_example');
  assert.throws(()=>stripeApiKey({...enabled,STRIPE_LIVE_SECRET_KEY:'sk_test_example'},true));
  const order={id:'order-1',is_official:true,payment_livemode:true,fee_cents:0,stripe_account_id:''};
  assert.equal(matchesOfficialLiveOrder(order),true);
  assert.equal(matchesOfficialLiveOrder({...order,fee_cents:1}),false);
  assert.equal(matchesOfficialLiveOrder({...order,is_official:false}),false);
  assert.equal(matchesOfficialLiveOrder({...order,payment_livemode:false}),false);
  assert.equal(matchesOfficialLiveOrder({...order,stripe_account_id:'acct_independent'}),false);
  assert.deepEqual(checkoutPaymentData(order),{metadata:{official_order_id:'order-1'}});
  assert.deepEqual(refundPaymentData(true),{});
});
test('refund and receipt mode follow the recorded order rather than marketplace mode',()=>{
  assert.equal(orderStripeMode({payment_livemode:true,stripe_session_id:'cs_live_order'}),true);
  assert.equal(orderStripeMode({payment_livemode:null,stripe_session_id:'cs_test_legacy'}),false);
  assert.equal(orderStripeMode({payment_livemode:false,stripe_session_id:null}),false);
  assert.throws(()=>orderStripeMode({payment_livemode:false,stripe_session_id:'cs_live_order'}));
  assert.throws(()=>orderStripeMode({payment_livemode:null,stripe_session_id:null}));
  assert.throws(()=>orderStripeMode({payment_livemode:true,stripe_session_id:'malformed'}));
});
