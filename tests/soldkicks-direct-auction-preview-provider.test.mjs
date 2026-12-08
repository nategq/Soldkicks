import assert from 'node:assert/strict';
import test from 'node:test';
import {readAuctionPreviewScope} from '../src/lib/soldkicks-direct-auction-preview-scope.mjs';
import {buildAuctionPreviewStripeProvider} from '../src/lib/soldkicks-direct-auction-preview-provider.mjs';

const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',
  VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),VERCEL_URL:'soldkicks-example12-extra-a4a9.vercel.app',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',
  SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_'+'T'.repeat(20)};
const scope=readAuctionPreviewScope(env);
const seller=scope.sellerAccountId;
const buyer=scope.buyerIds[0];
const round='12345678-1234-4234-8234-000000000001';
const consent='12345678-1234-4234-8234-000000000002';
const room='12345678-1234-4234-8234-000000000003';
const attempt='12345678-1234-4234-8234-000000000004';

function fixture(){
  let intent, wrongPlatform=false, fakeMode=false, captured=0;
  const calls=[];
  const cb=(method,c)=>{calls.push(method);assert.equal(c.stripeAccount,seller);};
  const stripe={
    accounts:{retrieve:async(id)=>id?{id,type:'standard',charges_enabled:true,payouts_enabled:true}:
      {id:wrongPlatform?'acct_Unapproved':scope.platformAccountId}},
    customers:{
      create:async(params,c)=>{cb('createCustomer',c);assert.ok(c.idempotencyKey.endsWith(buyer));assert.ok(!params.email);
        return {id:'cus_SandboxBuyer',metadata:params.metadata,livemode:false};},
      retrieve:async(id,_arg,c)=>{cb('readCustomer',c);return {id,metadata:{soldkicks_private_auction_qa_buyer:buyer},
        livemode:fakeMode};}
    },
    checkout:{sessions:{
      create:async(p,c)=>{cb('createSession',c);assert.deepEqual(p.allowed_payment_method_types,['card']);
        assert.equal(p.mode,'setup');return {id:'cs_test_session',livemode:false};},
      retrieve:async(id,_p,c)=>{cb('readSession',c);return {id,livemode:false};}
    }},
    paymentMethods:{retrieve:async(id,_p,c)=>{cb('readPaymentMethod',c);return {
      id,livemode:false,type:'card',customer:'cus_SandboxBuyer'};}},
    paymentIntents:{
      create:async(p,c)=>{cb('idempotentCreate',c);
        assert.equal(p.capture_method,'manual');assert.equal(p.amount,1000);
        assert.equal(c.idempotencyKey,'sk-entry-v1-'+attempt);
        intent??={...p,id:'pi_SandboxHold',livemode:false,status:'requires_capture',amount_received:0,amount_capturable:1000};
        return {...intent,status:'requires_capture'};},
      retrieve:async(id,p,c)=>{cb('readIntent',c);assert.deepEqual(p.expand,['latest_charge']);return {
        ...intent,id,latest_charge:{object:'charge',id:'ch_SandboxHold',livemode:false,currency:'usd',
          payment_intent:id,amount:1000,captured:captured>0,amount_captured:captured,status:'succeeded',
          payment_method_details:{type:'card'}}};},
      cancel:async(id,_payload,c)=>{cb('cancel',c);assert.equal(id,intent.id);
        intent.status='canceled';intent.amount_capturable=0;}
    }
  };
  return {provider:buildAuctionPreviewStripeProvider({scope,stripe}),calls,
    failPlatform:()=>{wrongPlatform=true;},liveResult:()=>{fakeMode=true;},capture:()=>{captured=1000;}};
}
const hold=()=>({roundId:round,buyerId:buyer,consentId:consent,sellerAccount:seller,customerId:'cus_SandboxBuyer',
  paymentMethodId:'pm_SandboxCard',amountCents:1000,currency:'usd',replayUntil:new Date(Date.now()+60000).toISOString(),
  idempotencyKey:'sk-entry-v1-'+attempt});

test('hosted scope pins the exact project, protected deployment, branch, three actors and test key',()=>{
  for(const overrides of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{VERCEL_GIT_COMMIT_SHA:'bad'},
    {VERCEL_URL:'soldkicks.com'},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
    {SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_live_'+'L'.repeat(20)},
    {SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved'},{STRIPE_MODE:'live'},
    {STRIPE_SECRET_KEY:env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY}]){
    assert.equal(readAuctionPreviewScope({...env,...overrides}),null);
  }
  assert.equal(scope.buyerIds.length,2);
  assert.throws(()=>buildAuctionPreviewStripeProvider({scope:{...scope},stripe:{}}),/unavailable/);
});

test('provider starts card-only Checkout scoped to the dedicated buyer and returns to the exact room',async()=>{
  const x=fixture();
  assert.equal(await x.provider.reserveCustomer({buyerId:buyer,sellerAccount:seller}),'cus_SandboxBuyer');
  const metadata={sk_scope:'soldkicks-direct-auction-card-v1',sk_room:room,sk_round:round,sk_consent:consent};
  const params={mode:'setup',currency:'usd',customer:'cus_SandboxBuyer',allowed_payment_method_types:['card'],
    metadata,setup_intent_data:{metadata},success_url:scope.origin+'/live/'+room+'?auctionCard=complete',
    cancel_url:scope.origin+'/live/'+room+'?auctionCard=canceled'};
  const args={stripeAccount:seller,idempotencyKey:'sk-auction-buyer-setup-'+consent};
  assert.equal((await x.provider.createSetupSession(params,args)).session.id,'cs_test_session');
  await assert.rejects(()=>x.provider.createSetupSession({...params,success_url:'https://soldkicks.com'},args));
  await assert.rejects(()=>x.provider.readSession('cs_live_session',args));
  await assert.rejects(()=>x.provider.reserveCustomer({buyerId:scope.hostId,sellerAccount:seller}));
  assert.equal(x.calls.filter(v=>v==='createSession').length,1);
});

test('verified manual $10 hold is canceled once, and a retry reads the same zero-capture authorization',async()=>{
  const x=fixture(); const h=hold();
  const first=await x.provider.authorizeAndRelease(h);
  const again=await x.provider.authorizeAndRelease(h);
  assert.equal(first.intentId,again.intentId);
  assert.deepEqual([again.status,again.liveMode,again.releasedCents,again.capturedCents],['canceled',false,1000,0]);
  assert.equal(x.calls.filter(s=>s==='cancel').length,1);
});

test('wrong platform, customer, live mode, expired replay, or captured money never authorizes a release',async()=>{
  const h=hold();
  const a=fixture();a.failPlatform();await assert.rejects(()=>a.provider.authorizeAndRelease(h));assert.deepEqual(a.calls,[]);
  const b=fixture();b.liveResult();await assert.rejects(()=>b.provider.authorizeAndRelease(h));assert.deepEqual(b.calls,['readCustomer']);
  const c=fixture();await assert.rejects(()=>c.provider.authorizeAndRelease({...h,buyerId:scope.buyerIds[1]}));
  assert.deepEqual(c.calls,['readCustomer']);
  const d=fixture();d.capture();await assert.rejects(()=>d.provider.authorizeAndRelease(h));assert.ok(!d.calls.includes('cancel'));
  const e=fixture();await assert.rejects(()=>e.provider.authorizeAndRelease({...h,replayUntil:'2000-01-01'}));
  assert.deepEqual(e.calls,[]);
});

test('only a branded Sandbox lifecycle plus Sandbox store reaches canonical card setup',async()=>{
  const {buildAuctionBuyerSetup}=await import('../src/lib/soldkicks-direct-auction-buyer-setup.mjs');
  const x=fixture();
  let storeCalls=0;
  const customerId='cus_SandboxBuyer';
  const lifecycle={mode:'hosted-sandbox',origin:scope.origin,previewScope:scope,authorize:async()=>true};
  const store={scope:'hosted-private-test',
    reserve:async()=>{storeCalls++;return {roomId:room,roundId:round,buyerId:buyer,accountId:'acct_WrongSeller',
      consentId:consent,customerId,state:'reserved',mayReplay:true};},
  };
  assert.throws(()=>buildAuctionBuyerSetup({lifecycle,store:{...store,scope:'production-private-live'},provider:x.provider}),/composition/);
  assert.throws(()=>buildAuctionBuyerSetup({lifecycle:{...lifecycle,previewScope:{...scope}},store,provider:x.provider}),/composition/);
  const flow=buildAuctionBuyerSetup({lifecycle,store,provider:x.provider});
  const req={roomId:room,roundId:round,buyerId:scope.hostId,consentVersion:'soldkicks-direct-auction-card-v1'};
  assert.deepEqual(await flow.start(req),{state:'unavailable'});
  assert.equal(storeCalls,0);
  assert.deepEqual(await flow.start({...req,buyerId:buyer}),{state:'unavailable'});
  assert.equal(storeCalls,1);
  assert.deepEqual(x.calls,[]);
});
