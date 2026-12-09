import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {createHmac,randomBytes} from 'node:crypto';
import {multiSellerLiveWorker as worker,multiSellerLiveWebhook as webhook,multiSellerLiveScheduler as scheduler,multiSellerLiveWinnerAuth as winnerAuth} from '../src/lib/soldkicks-multi-seller-auction-live-transport.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const platform='acct_1UhWcfL3kS8Xmdg8',origin='https://soldkicks.com';
const key=x=>'rk_live_'+x+randomBytes(20).toString('hex');
const secret='whsec_'+randomBytes(20).toString('hex'),bearer='synthetic-worker-test-only-valid-0123456';
const readKey=key('Read'),writeKey=key('Write');
const schedSecret='synthetic-scheduler-test-only-0123456';
const env={VERCEL_ENV:'production',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),STRIPE_MODE:'test',NEXT_PUBLIC_APP_URL:origin,
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME:'approved',SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT:'drain',
  SOLDKICKS_MULTI_SELLER_AUCTION_WINNER_AUTH:'enabled',SOLDKICKS_MULTI_SELLER_AUCTION_PUBLISHABLE_KEY:('pk_live_'+'Y'.repeat(24)),
  SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_KEY:writeKey,SOLDKICKS_MULTI_SELLER_AUCTION_RECONCILE_KEY:readKey,
  SOLDKICKS_MULTI_SELLER_AUCTION_SCHEDULER_SECRET:schedSecret,SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_SECRET:bearer,SOLDKICKS_MULTI_SELLER_AUCTION_WEBHOOK_SECRET:secret};
const sdk=new Stripe('sk_test_'+randomBytes(20).toString('hex'));
const now=new Date().toISOString(),ago=new Date(Date.now()-45000).toISOString();
function fixture({suffix='First',other=false,mode=true,attested=true,authentication=false}={}){
 const offset=suffix==='First'?0:10;
 const [roomId,roundId,claimKey,sellerId,buyerId]=[1,2,3,4,5].map(n=>id(n+offset));
 const user={id:buyerId,email_confirmed_at:now,is_anonymous:false};
 const ids={roomId,roundId},frozenSeller='acct_Independent'+suffix;
 const paidId='pi_Winner'+suffix,customer='cus_Buyer'+suffix,card='pm_Card'+suffix;
 const metadata={soldkicks_auction_round:roundId,soldkicks_auction_claim:claimKey};
 const round={...ids,sellerId,sellerAccount:frozenSeller,state:'claimed',openedAt:ago,closesAt:now,serverNow:now};
 const claim={...ids,claimKey,sellerId,buyerId,sellerAccount:frozenSeller,state:'reserved',intentId:null,
   amountCents:1500,feeCents:105,customerId:customer,paymentMethodId:card,bidId:id(6+offset),consentId:id(7+offset)};
 const initial={id:paidId,object:'payment_intent',livemode:mode,amount:1500,application_fee_amount:105,currency:'usd',
   customer,payment_method:card,payment_method_types:['card'],capture_method:'automatic',metadata,
   status:'requires_confirmation',amount_received:0,amount_capturable:0};
 let intent,linked,approval=true;
 const calls=[],captures=new Set(),orders=new Set();
 async function rpc(name,args){
  calls.push(name);
  if(name==='soldkicks_auction_read_multi_seller_binding')return {sellerId,accountId:frozenSeller,kind:'independent',scope:'soldkicks_live_direct_marketplace_v1',approved:approval,tradeAllowed:approval};
  if(name==='soldkicks_auction_read_multi_seller_round')return {...ids,immutable:true,sellerId,kind:'independent',accountId:frozenSeller};
  if(name==='soldkicks_auction_multi_live_read_exact_claim')return linked?{...claim,state:'charging',intentId:linked}:claim;
  const prefix='soldkicks_auction_multi_live_';
  assert.ok(name.startsWith(prefix));
  const operation=name.slice(prefix.length);
  if(operation==='assert_scope')return attested?{state:'multi_seller_runtime_verified',databaseRef:'aloahvgxogdhyflipppr',purpose:args.p_purpose,...(args.p_purpose==='worker'?{deploymentSha:env.VERCEL_GIT_COMMIT_SHA}:{})}:null;
  if(operation==='read_winner_auth_claim')return args.p_buyer===buyerId&&linked?{...claim,state:'charging',intentId:linked}:null;
  if(operation==='reserve_winner_auth')return args.p_buyer===buyerId&&args.p_intent===linked;
  if(operation==='list_due_rounds'){assert.equal(args.p_limit,3);return [ids];}
  if(operation==='read_exact_room_round')return round;
  if(operation==='acquire_mapped_round')return {...ids,claimKey,outcome:'claimed'};
  if(operation==='reserve_provider_lane')return true;
  if(operation==='bind_provider_intent'){linked=args.p_intent;return true;}
  if(operation==='release_paid_room'){assert.equal(args.p_round,roundId);assert.ok(orders.size>0);return 'duplicate';}
  if(operation==='consume_verified_terminal'){
    assert.equal(args.p_intent,paidId);assert.equal(args.p_round,roundId);assert.equal(args.p_action,'paid_order');
    if(orders.has(args.p_event))return 'duplicate';orders.add(args.p_event);return 'applied';
  }
  throw Error('old or unknown mutation');
 }
 const stripeRead={webhooks:sdk.webhooks,accounts:{async retrieve(a){
  if(a===null)return {id:platform};
  assert.equal(a,frozenSeller);
  return {id:a,livemode:true,type:'standard',country:'US',charges_enabled:true,payouts_enabled:true,
    details_submitted:true,capabilities:{card_payments:'active',transfers:'active'},
    metadata:{profile_id:sellerId,soldkicks_direct_scope:'soldkicks_live_direct_marketplace_v1'},
    controller:{stripe_dashboard:{type:'full'},requirement_collection:'stripe',fees:{payer:'account'},losses:{payments:'stripe'}},
    requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}};
 }},paymentIntents:{async retrieve(pi,_p,o){calls.push('retrieve');assert.equal(pi,paidId);assert.equal(o.stripeAccount,frozenSeller);return intent;}}};
 const stripeWrite={accounts:stripeRead.accounts,paymentIntents:{
  async create(p,o){
    calls.push('create');assert.equal(o.stripeAccount,frozenSeller);assert.equal(p.confirm,false);
    assert.equal('payment_method_types' in p,false);assert.deepEqual(p.allowed_payment_method_types,['card']);
    return intent=initial;
  },
  async confirm(pi,p,o){
    calls.push('confirm');assert.equal(pi,paidId);assert.equal(o.stripeAccount,frozenSeller);
    if(authentication){
      if(!p.off_session){
        assert.match(o.idempotencyKey,/^soldkicks-win-auth-v1-[a-f0-9]{64}$/);
        return intent={...initial,status:'requires_action',next_action:{type:'use_stripe_sdk'},
          client_secret:paidId+'_secret_NeverRealFixture1234'};
      }
      return intent={...initial,status:'requires_payment_method',payment_method:null,
        last_payment_error:{code:'authentication_required',payment_method:{id:card}}};
    }
    assert.match(o.idempotencyKey,/^soldkicks-auction-v1-confirm-[a-f0-9]{64}$/);
    assert.equal(p.off_session,true);captures.add(o.idempotencyKey);
    return intent={...initial,status:'succeeded',amount_received:1500,
      latest_charge:{object:'charge',id:'ch_ValidWinner',livemode:true,payment_intent:paidId,paid:true,captured:true,
        amount_captured:1500,status:'succeeded',currency:'usd',refunded:false,disputed:false,amount_refunded:0,
        payment_method_details:{type:'card'}}};
  },
 }};
 function event(overrides={},tamper=false){
  const payload=JSON.stringify({id:'evt_Terminal'+suffix,account:other?'acct_UnrelatedSeller':frozenSeller,livemode:true,
    type:'payment_intent.succeeded', data:{object:{id:paidId,object:'payment_intent',livemode:true,metadata}},...overrides});
  return new Request(origin+'/api/webhooks/stripe-auction-multi-seller',{method:'POST',body:payload+(tamper?' ':''),
    headers:{'stripe-signature':sdk.webhooks.generateTestHeaderString({payload,secret})}});
 }
 const job=()=>new Request(origin+'/api/internal/auction-multi-seller-worker',{method:'POST',body:JSON.stringify(ids),
   headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer}});
 return {ids,user,job,event,calls,orders,captures,withdraw:()=>{approval=false;},
   ports:{env,rpc,viewer:async()=>user,makeStripe(k){assert.ok(k===readKey||k===writeKey);return k===readKey?stripeRead:stripeWrite;}}};
}
test('two independent frozen merchants route to their own Stripe account, without a second charge or order on replay',async()=>{
 for(const suffix of ['First','Second']){
   const x=fixture({suffix});
   for(let i=0;i<2;i++)assert.deepEqual(await (await worker(x.job(),x.ports)).json(),{state:'await_signed_terminal'});
   assert.equal(x.captures.size,1);
   assert.equal(x.calls.filter(n=>n==='confirm').length,1);
   assert.ok(x.calls.indexOf('soldkicks_auction_multi_live_bind_provider_intent')<x.calls.indexOf('confirm'));
   x.withdraw(); // Frozen settlement remains valid after prospective eligibility is withdrawn.
   x.ports.env={...env,SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME:'off',SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_KEY:undefined};
   assert.equal((await worker(x.job(),x.ports)).status,404);
   assert.equal((await webhook(x.event({account:'acct_WrongConnectedSeller'}),x.ports)).status,503);
   assert.equal((await webhook(x.event({},true),x.ports)).status,400);
   assert.equal(x.orders.size,0);
   assert.deepEqual(await (await webhook(x.event(),x.ports)).json(),{state:'applied'});
   assert.deepEqual(await (await webhook(x.event(),x.ports)).json(),{state:'duplicate'});
   assert.equal(x.orders.size,1);
 }
});
test('default off, missing attestation, reusing pilot keys and cross-mode provider data never create a payable order',async()=>{
 const no=fixture();
 for(const change of [{SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT:undefined},{VERCEL_ENV:'preview'},
   {SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY:readKey}]){
   const ports={...no.ports,env:{...env,...change}};
   assert.equal((await worker(no.job(),ports)).status,404);
   assert.equal((await webhook(no.event(),ports)).status,404);
 }
 assert.deepEqual(no.calls,[]);
 const changed=fixture();
 assert.equal((await worker(changed.job(),{...changed.ports,env:{...env,VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)}})).status,404);
 assert.deepEqual(changed.calls,['soldkicks_auction_multi_live_assert_scope']);
 const missing=fixture({attested:false});
 assert.equal((await worker(missing.job(),missing.ports)).status,404);
 assert.equal((await webhook(missing.event(),missing.ports)).status,404);
 const invalid=fixture({mode:false});
 assert.equal((await worker(invalid.job(),invalid.ports)).status,503);
 assert.equal(invalid.captures.size,0);
 assert.equal(invalid.orders.size,0);
});

test('signed HEAD scheduler accepts only exact origin and purpose; bounded work is deferred and no account is supplied',async()=>{
 const x=fixture(),pending=[];
 const path='/api/internal/auction-multi-seller-scheduler';
 const build=(method='HEAD',extra='',stamp=String(Math.floor(Date.now()/1000)),signer=schedSecret)=>new Request(origin+path+extra,{
  method,headers:{'X-SoldKicks-Auction-Time':stamp,'X-SoldKicks-Auction-Signature':
   createHmac('sha256',signer).update('soldkicks-auction-multi-seller-v1:HEAD:'+path+':'+stamp).digest('hex')},
 });
 let recoveries=0;
 const ports={...x.ports,defer:f=>pending.push(f),reportReview:()=>assert.fail('unexpected dispatch failure'),
   cleanupEntryHolds:async()=>{recoveries++;return {state:'complete'}},cleanupConfigured:()=>true,
   listUnpaidStockReleases:async()=>[],releaseUnpaidStock:()=>assert.fail('No stock release pending'),
 };
 for(const bad of [build('GET'),build('HEAD','?seller=acct_Unrelated'),build('HEAD','',String(Math.floor(Date.now()/1000)-60)),
  build('HEAD','',undefined,bearer)])assert.equal((await scheduler(bad,ports)).status,404);
 assert.deepEqual(x.calls,[]);
 const response=await scheduler(build(),ports);
 assert.equal(response.status,202);assert.equal(response.headers.get('x-soldkicks-auction-state'),'accepted');
 assert.equal(x.captures.size,0);
 await pending.shift()();
 assert.equal(x.captures.size,1);
 assert.equal(x.orders.size,0);
 assert.equal(recoveries,1);
 const missing=fixture({attested:false});
 assert.equal((await scheduler(build(),{...missing.ports,defer:()=>assert.fail('no DB authority')})).status,404);
 const probeStamp=String(Math.floor(Date.now()/1000));
 const probe=(prefix='soldkicks-auction-multi-seller-probe-v1')=>new Request(origin+path,{method:'HEAD',headers:{
  'X-SoldKicks-Auction-Time':probeStamp,'X-SoldKicks-Auction-Purpose':'probe',
  'X-SoldKicks-Auction-Signature':createHmac('sha256',schedSecret).update(prefix+':HEAD:'+path+':'+probeStamp).digest('hex'),
 }});
 const beforeProbe=[...x.calls], probeResponse=await scheduler(probe(),{...ports,defer:()=>assert.fail('must not dispatch')});
 assert.equal(probeResponse.status,200);assert.equal(probeResponse.headers.get('x-soldkicks-auction-state'),'verified_read_only');
 assert.deepEqual(x.calls,[...beforeProbe,'soldkicks_auction_multi_live_assert_scope']);
 assert.equal((await scheduler(probe('soldkicks-auction-multi-seller-v1'),ports)).status,404);
 assert.equal((await scheduler(probe(),missing.ports)).status,404);
 assert.equal((await scheduler(probe(),{...ports,cleanupConfigured:()=>false})).status,404);
 const verifyPorts={
  ...ports,env:{...env,SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT:'verify',
   SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME:undefined,SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_KEY:undefined},
  cleanupConfigured:()=>assert.fail('verify must not read charge-capable configuration'),
  defer:()=>assert.fail('verify must not dispatch'),
 };
 assert.equal((await scheduler(build(),verifyPorts)).status,404);
 assert.equal((await scheduler(probe('soldkicks-auction-multi-seller-v1'),verifyPorts)).status,404);
 const beforeVerify=[...x.calls];
 const verifyResponse=await scheduler(probe(),verifyPorts);
 assert.equal(verifyResponse.status,200);
 assert.equal(verifyResponse.headers.get('x-soldkicks-auction-state'),'verified_read_only');
 assert.deepEqual(x.calls,[...beforeVerify,'soldkicks_auction_multi_live_assert_scope']);
 assert.equal(recoveries,1); // Probe and bad authentication never invoke cleanup.
 const noDue={...ports,rpc:(name,args)=>name.endsWith('_list_due_rounds')?[]:x.ports.rpc(name,args)};
 assert.equal((await scheduler(build(),noDue)).status,202);
 await pending.shift()();
 assert.equal(recoveries,2);
 const targets=[{roomId:id(888),roundId:id(889)}], released=[];
 const stockOnly={...noDue,cleanupEntryHolds:async()=>({state:'complete'}),
   listUnpaidStockReleases:async limit=>{assert.equal(limit,3);return targets;},
   releaseUnpaidStock:async r=>{released.push(r);return 'released';}};
 assert.equal((await scheduler(probe(),stockOnly)).status,200);
 assert.deepEqual(released,[]); // The proof cannot release inventory.
 assert.equal((await scheduler(build(),stockOnly)).status,202);
 await pending.shift()();
 assert.deepEqual(released,targets);
 const badTargets={...stockOnly,listUnpaidStockReleases:async()=>[...targets,...targets],
   releaseUnpaidStock:()=>assert.fail('Duplicate stock target dispatched'),reportReview:()=>released.push('review')};
 assert.equal((await scheduler(build(),badTargets)).status,202);
 await pending.shift()();
 assert.deepEqual(released,[...targets,'review']);
 let reviews=0;
 const failedDiscovery={...noDue,reportReview:()=>{reviews++},
   async rpc(name,args){if(name.endsWith('_list_due_rounds'))throw Error('database unavailable');return x.ports.rpc(name,args);}};
 assert.equal((await scheduler(build(),failedDiscovery)).status,202);
 await pending.shift()();
 assert.equal(recoveries,3);
 assert.equal(reviews,1);


});

test('browser winner 3DS confirms only original card and intent after namespaced durable reservation',async()=>{
 const x=fixture({authentication:true});
 assert.equal((await (await worker(x.job(),x.ports)).json()).state,'buyer_authentication_pending');
 const request=(from=origin)=>new Request(origin+'/api/live/direct-auction-multi-seller/winner-auth',{
   method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify({...x.ids,action:'start'}),
 });
 assert.equal((await winnerAuth(request('https://fake.soldkicks.invalid'),x.ports)).status,404);
 assert.equal((await winnerAuth(request(),{...x.ports,viewer:async()=>({...x.user,id:id(100)})})).status,409);
 const response=await winnerAuth(request(),x.ports);
 assert.deepEqual(await response.json(),{state:'authentication_required',clientSecret:'pi_WinnerFirst_secret_NeverRealFixture1234',
   stripeAccount:'acct_IndependentFirst',publishableKey:env.SOLDKICKS_MULTI_SELLER_AUCTION_PUBLISHABLE_KEY});
 assert.equal(response.headers.get('referrer-policy'),'no-referrer');
 assert.equal(x.calls.filter(n=>n==='create').length,1);
 assert.ok(x.calls.indexOf('soldkicks_auction_multi_live_reserve_winner_auth')<x.calls.lastIndexOf('confirm'));
 assert.equal(x.orders.size,0);
});

test('live winner 3DS can reuse the platform publishable identifier without accepting test keys',async()=>{
 const x=fixture({authentication:true});
 assert.equal((await (await worker(x.job(),x.ports)).json()).state,'buyer_authentication_pending');
 const request=()=>new Request(origin+'/api/live/direct-auction-multi-seller/winner-auth',{
   method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({...x.ids,action:'start'}),
 });
 const fallbackEnv={...env,SOLDKICKS_MULTI_SELLER_AUCTION_PUBLISHABLE_KEY:undefined};
 const from=(candidate,overrides={})=>({...x.ports,env:{...fallbackEnv,
   SOLDKICKS_DIRECT_AUCTION_LIVE_PUBLISHABLE_KEY:candidate,...overrides}});
 assert.equal((await winnerAuth(request(),from(undefined))).status,404);
 assert.equal((await winnerAuth(request(),from('pk_test_'+'X'.repeat(24)))).status,404);
 const liveKey='pk_live_'+'P'.repeat(24);
 assert.equal((await winnerAuth(request(),from(liveKey,{SOLDKICKS_MULTI_SELLER_AUCTION_PUBLISHABLE_KEY:'invalid'}))).status,404);
 const result=await winnerAuth(request(),from(liveKey));
 assert.equal(result.status,200);
 assert.equal((await result.json()).publishableKey,liveKey);
 assert.equal(x.calls.filter(n=>n==='create').length,1);
 assert.equal(x.orders.size,0);
});
