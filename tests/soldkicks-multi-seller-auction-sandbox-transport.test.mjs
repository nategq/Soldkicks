import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {randomBytes} from 'node:crypto';
import {multiSellerSandboxWorker as worker,multiSellerSandboxWebhook as webhook,
  multiSellerSandboxWinnerAuth as auth} from '../src/lib/soldkicks-multi-seller-auction-sandbox-transport.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [roomId,roundId,claimKey,buyerId,sellerId]=[1,2,3,4,5].map(id);
const scope='https://soldkicks-qa1234567-extra-a4a9.vercel.app',token='SyntheticWorkerBearerNeverLive0123456789';
const secret='whsec_'+randomBytes(20).toString('hex'),stripeKey='sk_test_'+randomBytes(20).toString('hex');
const platform='acct_1UhOA1LgC2aFSiLC',seller='acct_TestSeller',foreign='acct_TestForeignSeller',intentId='pi_TestWinner';
const env={SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',STRIPE_MODE:'test',VERCEL_ENV:'preview',
  VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  NEXT_PUBLIC_APP_URL:'https://soldkicks.com',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),VERCEL_URL:new URL(scope).hostname,SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:stripeKey,
  SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:platform,SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WORKER_SECRET:token,
  SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WEBHOOK_SECRET:secret,SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PUBLISHABLE_KEY:'pk_test_SyntheticFixtureNeverLive'};
const customerId='cus_TestBuyer',paymentMethodId='pm_TestCard',metadata={soldkicks_auction_round:roundId,soldkicks_auction_claim:claimKey};
const now=new Date().toISOString(),earlier=new Date(Date.now()-20000).toISOString();
const ids={roomId,roundId};
const round={...ids,sellerId,sellerAccount:seller,openedAt:earlier,closesAt:now,serverNow:now,state:'claimed'};
const claim={...ids,claimKey,sellerId,sellerAccount:seller,buyerId,customerId,paymentMethodId,amountCents:2000,
  feeCents:140,bidId:id(6),consentId:id(7),state:'reserved',intentId:null};
const sdk=new Stripe(stripeKey);
const winner={id:intentId,object:'payment_intent',livemode:false,amount:2000,currency:'usd',amount_received:0,
  amount_capturable:0,application_fee_amount:140,capture_method:'automatic',confirmation_method:'automatic',
  customer:customerId,payment_method:paymentMethodId,payment_method_types:['card'],metadata,status:'requires_confirmation'};
const paid={...winner,status:'succeeded',amount_received:2000,latest_charge:{object:'charge',id:'ch_TestWinner',
  payment_intent:intentId,livemode:false,currency:'usd',paid:true,captured:true,status:'succeeded',amount_captured:2000,
  refunded:false,disputed:false,amount_refunded:0,payment_method_details:{type:'card'}}};
function fixture({initial=null,verified=true,actor=buyerId,account=seller,host=sellerId,
  connectPlatform=platform,type='standard',providerProfile=host,providerDashboard='full',providerMarker='soldkicks_sandbox_dashboard_fixture_v1'}={}){
 const merchant={sellerId:host,sellerAccount:account};
 let c=initial?{...claim,...merchant,state:'charging',intentId}:{...claim,...merchant},pi=initial;
 const calls=[],terminal=[],events=new Set();
 const rpc=async(name,args)=>{
  assert.ok(name.startsWith('soldkicks_auction_multi_test_'));
  const op=name.slice('soldkicks_auction_multi_test_'.length);calls.push(op);
  if(op==='assert_scope'){assert.deepEqual(args,{p_platform:platform,p_origin:scope});return verified?{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'}:null;}
  if(op==='read_exact_room_round')return {...round,...merchant};
  if(op==='close_empty_round')return 'unavailable';
  if(op==='acquire_mapped_round')return {roundId,claimKey,outcome:'claimed'};
  if(op==='read_exact_claim')return c;
  if(op==='reserve_provider_lane')return true;
  if(op==='bind_provider_intent'){c={...c,state:'charging',intentId:args.p_intent};return true;}
  if(op==='read_winner_auth_claim')return args.p_buyer===buyerId?c:null;
  if(op==='reserve_winner_auth')return args.p_intent===intentId;
  if(op==='consume_verified_terminal'){
    assert.equal(args.p_intent,intentId);
    if(events.has(args.p_event))return 'duplicate';events.add(args.p_event);terminal.push(args.p_action);return 'applied';
  }
  if(op==='release_paid_room')return 'applied';
  throw Error('unknown RPC');
 };
 const stripe={webhooks:sdk.webhooks,accounts:{async retrieve(a){return a===null?{id:connectPlatform}:
  {id:a,type,livemode:false,country:'US',details_submitted:true,charges_enabled:true,payouts_enabled:true,
   capabilities:{card_payments:'active',transfers:'active'},
   requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]},
   controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:providerDashboard}},
   metadata:{profile_id:providerProfile,...(account==='acct_1Ujk8ALgC2nAxcaz'
     ?{soldkicks_onboarding_scope:'soldkicks_sandbox_direct_onboarding_v1'}:account==='acct_1UkZ7LLgC2TriSn5'
     ?{soldkicks_onboarding_scope:providerMarker}:{soldkicks_direct_scope:'soldkicks_live_direct_marketplace_v1'})}};}},paymentIntents:{
   async create(p,opts){assert.equal(opts.stripeAccount,account);calls.push('create');assert.equal(p.confirm,false);return pi=winner;},
   async retrieve(i,_p,opts){assert.equal(i,intentId);assert.equal(opts.stripeAccount,account);calls.push('retrieve');return pi;},
   async confirm(i,p,opts){assert.equal(i,intentId);assert.equal(opts.stripeAccount,account);calls.push('confirm');
     if(p.off_session===false)return pi={...winner,status:'requires_action',next_action:{type:'use_stripe_sdk'},
       client_secret:intentId+'_secret_TestSecret012345'};
     return pi=paid;},
 }};
 return {events,calls,terminal,observe(v){pi=v;},deps:{env:{...env,SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:connectPlatform},rpc,viewer:async()=>({id:actor,email_confirmed_at:now}),
  makeStripe(k){assert.equal(k,stripeKey);calls.push('stripe');return stripe;}}};
}
const request=(path,data=ids,headers={})=>new Request(scope+path,{method:'POST',body:JSON.stringify(data),
  headers:{'content-type':'application/json',...headers}});
const job=()=>request('/api/internal/auction-multi-seller-sandbox-worker',ids,{authorization:'Bearer '+token});
const threeDS=()=>request('/api/live/direct-auction-sandbox/winner-auth',{...ids,action:'start'},{origin:scope});
function event(account=seller,mode=false,tamper=false,type='payment_intent.succeeded'){
 const payload=JSON.stringify({id:'evt_TestWinner',account,livemode:mode,type,
  data:{object:{id:intentId,object:'payment_intent',livemode:mode,metadata}}});
 return new Request(scope+'/api/webhooks/stripe-auction-multi-seller-sandbox',{method:'POST',body:payload+(tamper?' ':''),
  headers:{'stripe-signature':sdk.webhooks.generateTestHeaderString({payload,secret})}});
}
test('worker and webhook execute same isolated canonical pipeline, no second capture or terminal order on retry',async()=>{
 const x=fixture();
 assert.deepEqual(await (await worker(job(),x.deps)).json(),{state:'await_signed_terminal'});
 assert.deepEqual(await (await worker(job(),x.deps)).json(),{state:'await_signed_terminal'});
 assert.equal(x.calls.filter(name=>name==='create').length,1);
 assert.equal(x.calls.filter(name=>name==='confirm').length,1);
 assert.ok(x.calls.indexOf('bind_provider_intent')<x.calls.indexOf('confirm'));
 assert.equal((await webhook(event(foreign),x.deps)).status,503);
 assert.equal((await webhook(event(seller,true),x.deps)).status,400);
 assert.equal((await webhook(event(seller,false,true),x.deps)).status,400);
 assert.equal(x.events.size,0);
 assert.deepEqual(await (await webhook(event(),x.deps)).json(),{state:'applied'});
 assert.deepEqual(await (await webhook(event(),x.deps)).json(),{state:'duplicate'});
 assert.equal(x.events.size,1);
});
test('all handlers fail closed on production, wrong Preview database, or missing attested scope',async()=>{
 for(const overrides of [{VERCEL_ENV:'production'},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
  {VERCEL_GIT_COMMIT_REF:'main'},{SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved'},
  {SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:'rk_live_SyntheticInvalidPreview'}]){
   const x=fixture(),deps={...x.deps,env:{...env,...overrides}};
   for(const [handler,q] of [[worker,job()],[webhook,event()],[auth,threeDS()]])assert.equal((await handler(q,deps)).status,404);
   assert.deepEqual(x.calls,[]);
 }
 const fail=fixture({verified:false});assert.equal((await worker(job(),fail.deps)).status,404);
 assert.deepEqual(fail.calls,['assert_scope']);
});
test('winner-only 3DS re-confirms the same bound Sandbox intent after durable reservation',async()=>{
 const initial={...winner,status:'requires_payment_method',payment_method:null,
   last_payment_error:{code:'authentication_required',payment_method:{id:paymentMethodId}}};
 const other=fixture({initial,actor:id(99)});
 assert.equal((await auth(threeDS(),other.deps)).status,404);
 assert.ok(!other.calls.includes('stripe'));
 const x=fixture({initial});
 const r=await auth(threeDS(),x.deps);
 assert.deepEqual(await r.json(),{state:'authentication_required',clientSecret:intentId+'_secret_TestSecret012345',
   publishableKey:env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PUBLISHABLE_KEY,stripeAccount:seller});
 assert.equal(r.headers.get('cache-control'),'private, no-store');
 assert.ok(x.calls.indexOf('reserve_winner_auth')<x.calls.indexOf('confirm'));
 assert.ok(!x.calls.includes('create'));
});

test('only the pinned historical profile/account may use a fully attested controller account in Sandbox',async()=>{
 const historical={account:'acct_1Ujk8ALgC2nAxcaz',host:'19ea7346-52ca-45c4-a575-f898fd04ed5d',
   connectPlatform:'acct_1UhOA1LgC2aFSiLC',type:'none'};
 const wrongPlatform=fixture({...historical,connectPlatform:'acct_OtherSandboxPlatform'});
 assert.equal((await worker(job(),wrongPlatform.deps)).status,404);
 assert.deepEqual(wrongPlatform.calls,[]);
 const ok=fixture(historical);
 assert.deepEqual(await (await worker(job(),ok.deps)).json(),{state:'await_signed_terminal'});
 assert.equal(ok.calls.filter(x=>x==='create').length,1);
 for(const x of [
  fixture({...historical,host:sellerId}),fixture({...historical,providerProfile:sellerId}),
  fixture({...historical,type:'express'}),fixture({...historical,providerDashboard:'express'}),
  fixture({type:'none'}),
  fixture({providerProfile:'f15640dd-29a2-41d7-b095-53af68694072'}),
  fixture({account:'acct_1UhZiHLXC9a8QD9m'}),
 ]){
   assert.equal((await worker(job(),x.deps)).status,503);
   assert.equal(x.calls.includes('create'),false);
   assert.equal(x.calls.includes('confirm'),false);
 }
});

test('the second dashboard test seller can settle but cannot use live enrollment provenance',async()=>{
 const b={account:'acct_1UkZ7LLgC2TriSn5',host:'896d353c-2422-4a5e-9f5e-a4e276fc514b'};
 const ok=fixture(b);
 assert.deepEqual(await (await worker(job(),ok.deps)).json(),{state:'await_signed_terminal'});
 assert.equal(ok.calls.filter(x=>x==='create').length,1);
 for(const alter of [{providerMarker:'soldkicks_live_direct_marketplace_v1'},{providerProfile:sellerId},
   {providerDashboard:'express'},{host:sellerId}]){
   const wrong=fixture({...b,...alter});
   assert.equal((await worker(job(),wrong.deps)).status,503);
   assert.equal(wrong.calls.includes('create'),false);
 }
});

test('operator verifies only the two fixed Sandbox merchants and cannot record ineligible Stripe accounts',async()=>{
 const {dedicatedSellerFixtures}=await import('../src/lib/soldkicks-sandbox-dedicated-sellers.mjs');
 const writes=[];
 const deps={
  env,
  makeStripe:()=>({accounts:{async retrieve(a){
   if(a===null)return {id:platform,livemode:false};
   const f=dedicatedSellerFixtures.find(x=>x.accountId===a);
   assert.ok(f);
   return {id:a,type:'standard',livemode:false,country:'US',details_submitted:true,charges_enabled:true,
    payouts_enabled:!deny||f===dedicatedSellerFixtures[0],
    capabilities:{card_payments:'active',transfers:'active'},requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]},
    controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}},
    metadata:{profile_id:f.sellerId,soldkicks_onboarding_scope:f.marker}};
  }}}),
  async rpc(name,args){
   if(name==='soldkicks_auction_multi_test_assert_scope')return writes.length===2?{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'}:null;
   assert.equal(name,'soldkicks_auction_multi_test_attest_historical_seller');writes.push(args);return true;
  }
 };
 const run=(authorization,p={action:'verify_dedicated_sellers'},d=deps)=>worker(request('/api/internal/auction-multi-seller-sandbox-worker',p,{authorization}),d);
 let deny=true;
 assert.equal((await run('wrong')).status,404);
 assert.equal((await run('Bearer '+token,{action:'verify_dedicated_sellers',sellerId})).status,400);
 assert.equal((await run('Bearer '+token,undefined,{...deps,env:{...env,VERCEL_ENV:'production'}})).status,404);
 assert.ok((await run('Bearer '+token)).status>=400);
 assert.deepEqual(writes,[]);
 deny=false;
 assert.deepEqual(await (await run('Bearer '+token)).json(),{state:'sandbox_sellers_verified'});
 assert.deepEqual(writes.map(x=>x.p_account),dedicatedSellerFixtures.map(x=>x.accountId));
 assert.ok(writes.every(x=>x.p_platform===platform&&x.p_origin===scope&&x.p_provider_mode==='test'&&x.p_actor===x.p_provider_profile));
});

test('composed 3DS abandonment and issuer decline do not open order or stock until a signed zero-capture event',async()=>{
 const initial={...winner,status:'requires_payment_method',payment_method:null,
   last_payment_error:{code:'authentication_required',payment_method:{id:paymentMethodId}}};
 const x=fixture({initial});
 const r=await auth(threeDS(),x.deps);
 assert.equal((await r.json()).state,'authentication_required');
 assert.equal((await (await worker(job(),x.deps)).json()).state,'buyer_authentication_pending');
 assert.equal((await (await worker(job(),x.deps)).json()).state,'buyer_authentication_pending');
 x.observe({...winner,status:'requires_payment_method',last_payment_error:{code:'card_declined',
   decline_code:'insufficient_funds',payment_method:{id:paymentMethodId}}});
 assert.equal((await webhook(event(seller,false,false,'payment_intent.payment_failed'),x.deps)).status,200);
 assert.equal((await webhook(event(),x.deps)).status,503,'signed success without provider success is not fulfillment evidence');
 assert.deepEqual(x.terminal,[]);
 assert.equal(x.calls.includes('release_paid_room'),false);
 x.observe({...winner,status:'canceled',latest_charge:null});
 assert.equal((await webhook(event(seller,false,true,'payment_intent.canceled'),x.deps)).status,400);
 assert.deepEqual(x.terminal,[]);
 const canceled=()=>event(seller,false,false,'payment_intent.canceled');
 assert.deepEqual(await (await webhook(canceled(),x.deps)).json(),{state:'applied'});
 assert.deepEqual(await (await webhook(canceled(),x.deps)).json(),{state:'duplicate'});
 assert.deepEqual(x.terminal,['zero_capture_relist']);
 assert.equal(x.calls.filter(c=>c==='confirm').length,1);
 assert.equal(x.calls.includes('create'),false);
 assert.equal(x.calls.includes('release_paid_room'),false);
});

test('composed 3DS success still needs the signed original intent webhook and survives replay',async()=>{
 const initial={...winner,status:'requires_payment_method',payment_method:null,
  last_payment_error:{code:'authentication_required',payment_method:{id:paymentMethodId}}};
 const x=fixture({initial});
 await auth(threeDS(),x.deps);
 x.observe(paid);
 assert.equal((await (await worker(job(),x.deps)).json()).state,'await_signed_terminal');
 assert.deepEqual(x.terminal,[]);
 assert.deepEqual(await (await webhook(event(),x.deps)).json(),{state:'applied'});
 assert.deepEqual(await (await webhook(event(),x.deps)).json(),{state:'duplicate'});
 assert.deepEqual(x.terminal,['paid_order']);
 assert.equal(x.calls.filter(c=>c==='confirm').length,1);
 assert.equal(x.calls.includes('create'),false);
});
