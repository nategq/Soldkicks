import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleDirectSandboxCheckout,handleDirectSandboxWebhook,handleDirectSandboxRefund} from '../src/lib/seller-direct-sandbox-routes.mjs';

const id='00000000-0000-0000-0000-000000000001';
const listingId='00000000-0000-0000-0000-000000000002';
const buyerId='00000000-0000-0000-0000-000000000003';
const sellerId='acct_OnlyTest';
const sessionId='cs_test_WiredFixture';
const intentId='pi_WiredFixture';
const origin='https://soldkicks-test.vercel.app';
const env={VERCEL_ENV:'preview',VERCEL_URL:'soldkicks-test.vercel.app',STRIPE_MODE:'test',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',SOLDKICKS_CONNECT_DIRECT_SANDBOX:'enabled',
  SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_test_WiredFixtureOnly',SOLDKICKS_CONNECT_SANDBOX_SELLER:sellerId,
  SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET:'whsec_WiredFixtureOnlySecret',
  SOLDKICKS_CONNECT_DIRECT_SANDBOX_BUYER_ID:buyerId};
const account={id:sellerId,country:'US',charges_enabled:true,payouts_enabled:true,
  controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}}};
const order={id,sellerAccountId:sellerId,status:'pending',title:'Sandbox QA Direct test',listingType:'buy_now',
  currency:'usd',isOfficial:false,livemode:false,totalCents:1000,feeCents:70,expiresAt:new Date(Date.now()+3300000).toISOString()};
const url='https://checkout.stripe.com/c/pay/fixture';
const metadata={soldkicks_direct_scope:'soldkicks_seller_direct_sandbox_v1',soldkicks_direct_order:id};
const completeSession={id:sessionId,livemode:false,mode:'payment',currency:'usd',amount_total:1000,
  status:'complete',payment_status:'paid',payment_intent:intentId,metadata};

function fixture({stored=order,eventChanges={},sessionChanges={},failBind=false}={}){
  const calls=[];
  const event={livemode:false,account:sellerId,type:'checkout.session.completed',
    data:{object:{id:sessionId,metadata}},...eventChanges};
  function Stripe(key){
    assert.equal(key,env.SOLDKICKS_CONNECT_SANDBOX_KEY);
    return {webhooks:{constructEvent(body,signature,secret){
      assert.equal(secret,env.SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET);
      if(signature!=='fixture-valid')throw Error('bad signature');
      assert.equal(body,'{"fixture":true}');
      calls.push('verified');return event;
    }},accounts:{async retrieve(seller){calls.push('account');assert.equal(seller,sellerId);return account;}},
      checkout:{sessions:{
        async create(data,scope){calls.push('create');assert.equal(scope.stripeAccount,sellerId);
          assert.equal(data.payment_intent_data.application_fee_amount,70);
          return {id:sessionId,livemode:false,status:'open',url};},
        async retrieve(id,_params,scope){calls.push('session');assert.equal(id,sessionId);assert.equal(scope.stripeAccount,sellerId);
          return {...completeSession,...sessionChanges};},
      }},
      refunds:{async create(data,scope){calls.push('refund');assert.equal(scope.stripeAccount,sellerId);
        assert.equal(data.payment_intent,intentId);assert.equal(data.refund_application_fee,true);
        assert.ok(!('reverse_transfer' in data));assert.match(scope.idempotencyKey,/^direct-sandbox-refund-/);
        return {id:'re_WireFixture',payment_intent:intentId,amount:data.amount,currency:'usd',metadata:data.metadata,status:'succeeded'};}},
      paymentIntents:{async retrieve(id,_params,scope){calls.push('intent');assert.equal(id,intentId);assert.equal(scope.stripeAccount,sellerId);
        return {id,amount:1000,amount_received:1000,application_fee_amount:70,status:'succeeded',currency:'usd',livemode:false,metadata};}},
    };
  }
  const context={env,Stripe,client:()=>({async rpc(name,args){calls.push(name);assert.equal(args.p_stripe_account,sellerId);
    return {data:name.endsWith('lookup')||name.endsWith('reserve')?stored:name.endsWith('bind')?!failBind:true};}}),
    loadBuyer:async()=>({id:buyerId}),listingAllowed:async()=>true};
  return {calls,context};
}
const checkout=(where=origin)=>new Request(origin+'/api/sandbox/direct-checkout',{method:'POST',
  headers:{origin:where},body:JSON.stringify({listingId})});
const webhook=(signature='fixture-valid')=>new Request(origin+'/api/sandbox/direct-checkout/webhook',{
  method:'POST',headers:{'stripe-signature':signature},body:'{"fixture":true}'});

test('production and wrong buyer or origin never hit Stripe or DB',async()=>{
  const {calls,context}=fixture();
  const production={...context,env:{...env,VERCEL_ENV:'production'}};
  assert.equal((await handleDirectSandboxCheckout(checkout(),production)).status,404);
  assert.equal((await handleDirectSandboxWebhook(webhook(),production)).status,404);
  assert.equal((await handleDirectSandboxCheckout(checkout('https://example.test'),context)).status,403);
  assert.equal((await handleDirectSandboxCheckout(checkout(),{...context,loadBuyer:async()=>null})).status,401);
  assert.equal((await handleDirectSandboxCheckout(checkout(),{...context,loadBuyer:async()=>({id})})).status,403);
  assert.deepEqual(calls,[]);
});

test('binds creation once before returning URL; a failed bind never exposes the URL',async()=>{
  const good=fixture();
  assert.equal((await (await handleDirectSandboxCheckout(checkout(),good.context)).json()).url,url);
  assert.deepEqual(good.calls,['soldkicks_direct_sandbox_reserve','account','create','soldkicks_direct_sandbox_bind']);
  const bad=fixture({failBind:true});
  const response=await handleDirectSandboxCheckout(checkout(),bad.context);
  assert.equal(response.status,409);
  assert.equal((await response.json()).url,undefined);
});

test('a previously bound open session is resumed without a new charge or reservation binding',async()=>{
  const {calls,context}=fixture({stored:{...order,sessionId},sessionChanges:{payment_status:'unpaid',status:'open',url}});
  assert.equal((await (await handleDirectSandboxCheckout(checkout(),context)).json()).url,url);
  assert.deepEqual(calls,['soldkicks_direct_sandbox_reserve','session']);
});

test('checks webhook signature before any DB read and cross-account events never read orders',async()=>{
  const good=fixture();
  assert.equal((await handleDirectSandboxWebhook(webhook('wrong'),good.context)).status,400);
  assert.deepEqual(good.calls,[]);
  const bad=fixture({eventChanges:{account:'acct_OtherSeller'}});
  assert.equal((await handleDirectSandboxWebhook(webhook(),bad.context)).status,400);
  assert.deepEqual(bad.calls,['verified']);
});

test('payment proof and expiry are reconciled against the exact bound session',async()=>{
  const paid=fixture({stored:{...order,sessionId}});
  assert.equal((await handleDirectSandboxWebhook(webhook(),paid.context)).status,200);
  assert.deepEqual(paid.calls,['verified','soldkicks_direct_sandbox_lookup','verified','session','intent','soldkicks_direct_sandbox_complete']);
  const duplicate=fixture({stored:{...order,sessionId,status:'paid',paymentIntentId:intentId}});
  assert.equal((await handleDirectSandboxWebhook(webhook(),duplicate.context)).status,200);
  assert.ok(!duplicate.calls.includes('soldkicks_direct_sandbox_complete'));
  const expired=fixture({stored:{...order,sessionId},eventChanges:{type:'checkout.session.expired'},
    sessionChanges:{status:'expired',payment_status:'unpaid',payment_intent:null}});
  assert.equal((await handleDirectSandboxWebhook(webhook(),expired.context)).status,200);
  assert.deepEqual(expired.calls,['verified','soldkicks_direct_sandbox_lookup','session','soldkicks_direct_sandbox_expire']);
});

test('refund requires confirmed Sandbox admin and validates Stripe evidence before recording',async()=>{
  const input={sessionId,amount:500,operation:'00000000-0000-0000-0000-000000000004'};
  const request=()=>new Request(origin+'/api/sandbox/direct-checkout/refund',{method:'POST',headers:{origin},body:JSON.stringify(input)});
  const {calls,context}=fixture({stored:{...order,sessionId,status:'paid',buyerId,paymentIntentId:intentId}});
  const ctx={...context,env:{...env,ADMIN_EMAIL:'qa@example.test'}};
  assert.equal((await handleDirectSandboxRefund(request(),ctx)).status,403);
  assert.deepEqual(calls,[]);
  const allowed={...ctx,loadBuyer:async()=>({email:'qa@example.test',email_confirmed_at:'yes'})};
  const response=await handleDirectSandboxRefund(request(),allowed);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{refundId:'re_WireFixture',amount:500,status:'succeeded'});
  assert.deepEqual(calls,['soldkicks_direct_sandbox_lookup','session','refund','soldkicks_direct_sandbox_refund_record']);
});
