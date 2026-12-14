import assert from 'node:assert/strict';
import test from 'node:test';
import {isLiveSellerStatusEvent,stripeApiKey,stripeWebhookSecrets} from '../src/lib/stripe-environment.ts';

test('selection does not reuse sandbox secrets or keys for live API operations',()=>{
  const env={STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_LIVE_SECRET_KEY:'sk_live_fixture'};
  assert.equal(stripeApiKey(env),'sk_test_fixture');
  assert.equal(stripeApiKey({...env,STRIPE_MODE:'live'}),'sk_live_fixture');
  assert.throws(()=>stripeApiKey({STRIPE_MODE:'live',STRIPE_SECRET_KEY:env.STRIPE_SECRET_KEY}));
  assert.throws(()=>stripeApiKey({...env,STRIPE_MODE:'live',STRIPE_LIVE_SECRET_KEY:'sk_test_fixture'}));
});

test('a live restricted server key works without allowing a live key in test mode',()=>{
  const live={STRIPE_MODE:'live',STRIPE_LIVE_SECRET_KEY:'rk_live_fixture'};
  assert.equal(stripeApiKey(live),'rk_live_fixture');
  assert.throws(()=>stripeApiKey({STRIPE_SECRET_KEY:'rk_live_fixture'}));
  assert.throws(()=>stripeApiKey({...live,STRIPE_LIVE_SECRET_KEY:'rk_test_fixture'}));
  assert.throws(()=>stripeApiKey({...live,STRIPE_LIVE_SECRET_KEY:'pk_live_fixture'}));
});

test('live webhook secrets have distinct scopes and are never read on preview',()=>{
  const env={
    STRIPE_WEBHOOK_SECRET:'sandbox checkout',
    STRIPE_CONNECT_WEBHOOK_SECRET:'sandbox connect',
    STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET:'production checkout',
    STRIPE_LIVE_CONNECT_WEBHOOK_SECRET:'production connect',
  };
  assert.equal(stripeWebhookSecrets({...env,VERCEL_ENV:'preview'}).length,2);
  assert.deepEqual(stripeWebhookSecrets({...env,VERCEL_ENV:'production'}),[
    {live:false,connect:false,secret:'sandbox checkout'},
    {live:false,connect:true,secret:'sandbox connect'},
    {live:true,connect:false,secret:'production checkout'},
    {live:true,connect:true,secret:'production connect'},
  ]);
});

test('only a matching verified live Connect account update can use the live seller status path',()=>{
  const env={VERCEL_ENV:'production',STRIPE_MODE:'test'};
  const event={livemode:true,type:'account.updated',account:'acct_A',data:{object:{id:'acct_A'}}};
  assert.equal(isLiveSellerStatusEvent(env,event),true);
  for (const rejected of [
    {...event,livemode:false},{...event,account:undefined},{...event,type:'payout.paid'},
    {...event,type:'checkout.session.completed'},{...event,data:{object:{id:'acct_B'}}},
    {...event,data:{object:null}},
  ]) assert.equal(Boolean(isLiveSellerStatusEvent(env,rejected)),false);
  assert.equal(isLiveSellerStatusEvent({...env,VERCEL_ENV:'preview'},event),false);
});
