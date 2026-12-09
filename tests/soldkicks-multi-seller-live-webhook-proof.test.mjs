import {randomBytes} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {multiSellerLiveWebhook as receive} from '../src/lib/soldkicks-multi-seller-auction-live-transport.mjs';

const secret=('whsec_'+randomBytes(24).toString('hex'));
const key=('rk_live_'+randomBytes(24).toString('hex'));
const platform='acct_1UhWcfL3kS8Xmdg8',seller='acct_StripeConnectFixture';
const url='https://soldkicks.com/api/webhooks/stripe-auction-multi-seller';
const env={VERCEL_ENV:'production',STRIPE_MODE:'test',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
 NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT:'verify',
 SOLDKICKS_MULTI_SELLER_AUCTION_RECONCILE_KEY:key,SOLDKICKS_MULTI_SELLER_AUCTION_WEBHOOK_SECRET:secret};
const stripe=new Stripe(('sk_test_'+randomBytes(24).toString('hex')));
const good={id:'evt_ProofFixture',type:'account.updated',livemode:true,account:seller,data:{object:{id:seller,object:'account'}}};
const run=(overrides={}, {deployment=env,sign=true,owner=platform,origin=url,sellerStatus=null}={})=>{
 const payload=JSON.stringify({...good,...overrides});
 const headers={'Stripe-Signature':stripe.webhooks.generateTestHeaderString({payload,secret})+(sign?'':'invalid')};
 const calls=[], diagnostics=[];
 const out=receive(new Request(origin,{method:'POST',headers,body:payload}),{env:deployment,
  reportVerificationFailure:(stage,status)=>diagnostics.push([stage,status]),
  rpc:()=>assert.fail('proof cannot read or mutate auction ledger'),
  makeStripe:k=>{assert.equal(k,key);return {webhooks:stripe.webhooks,accounts:{retrieve:async id=>{
   calls.push(id);if(id===seller&&sellerStatus!==null)throw Object.assign(new Error('private diagnostic fixture'),{statusCode:sellerStatus});return {id:id??owner};
  }},paymentIntents:{retrieve:()=>assert.fail('proof cannot read or mutate a payment')}};}
 });
 return {out,calls,diagnostics};
};
test('a signed production Connect update verifies with no auction or payment side effects',async()=>{
 const {out,calls}=run();
 const r=await out;
 assert.equal(r.status,200);
 assert.deepEqual(await r.json(),{state:'signed_connect_delivery_verified'});
 assert.deepEqual(calls,[null,seller]);
});
test('verification does not swallow a terminal event or accept test mode, tampering, wrong platform or origin',async()=>{
 assert.equal((await run({type:'payment_intent.succeeded'}).out).status,503);
 assert.equal((await run({livemode:false}).out).status,400);
 assert.equal((await run({}, {sign:false}).out).status,400);
 assert.equal((await run({account:platform}).out).status,400);
 assert.equal((await run({}, {owner:'acct_WrongPlatform'}).out).status,503);
 assert.equal((await run({}, {origin:url+'?fixture=1'}).out).status,404);
 assert.equal((await run({}, {deployment:{...env,VERCEL_ENV:'preview'}}).out).status,404);
});


test('a verification retry reports only the stage and allowed Stripe status',async()=>{
 const {out,diagnostics}=run({}, {sellerStatus:403});
 const response=await out;
 assert.equal(response.status,503);
 assert.deepEqual(await response.json(),{state:'retry'});
 assert.deepEqual(diagnostics,[['seller_read',403]]);
});
