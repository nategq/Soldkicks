import test from 'node:test';
import assert from 'node:assert/strict';
import {handleAuctionWinnerAuth,hasLiveWinnerAuthScope} from '../src/lib/soldkicks-live-direct-auction-winner-authentication.mjs';
const origin='https://soldkicks.com',route=origin+'/api/live/direct-auction/winner-auth';
const sellerId='9ed2292f-23c8-45e7-befd-1af15b9d43f6',sellerAccount='acct_1Uk6uMQ6vSdwFPCm';
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const read='rk_live_FixtureReadKey0000',write='rk_live_FixtureWriteKey0000';
const actor={id:u(1),email_confirmed_at:'2026-12-08T00:00:00Z'};
const roomId=u(2),roundId=u(3),claimKey=u(4),intentId='pi_OriginalFixture1';
const customerId='cus_OriginalFixture1',paymentMethodId='pm_OriginalFixture1';
const claim={state:'charging',roundId,claimKey,buyerId:actor.id,sellerId,sellerAccount,intentId,customerId,paymentMethodId,amountCents:1400,feeCents:98};
const secret=intentId+'_secret_OriginalFixture1';
const sample={id:intentId,object:'payment_intent',livemode:true,currency:'usd',amount:1400,capture_method:'automatic',confirmation_method:'automatic',
 application_fee_amount:98,customer:customerId,payment_method_types:['card'],metadata:{soldkicks_auction_round:roundId,soldkicks_auction_claim:claimKey},
 status:'requires_action',amount_received:0,amount_capturable:0,payment_method:paymentMethodId,next_action:{type:'use_stripe_sdk'},client_secret:secret};
const requiresCard={...sample,status:'requires_payment_method',payment_method:null,next_action:null,
 last_payment_error:{code:'authentication_required',payment_method:{id:paymentMethodId}}};
const env={NEXT_PUBLIC_APP_URL:origin,NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
 VERCEL_ENV:'production',STRIPE_MODE:'test',SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'drain',
 SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'live',SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved',
 SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY:'rk_live_FixtureWorkerDistinct0',
 SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET:'fixture-worker-bearer-distinct-0000',SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET:'fixture-cron-bearer-distinct-0000',
 SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE:sellerId,SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:sellerAccount,
 SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH:'enabled',SOLDKICKS_DIRECT_AUCTION_LIVE_PUBLISHABLE_KEY:'pk_live_FixturePublicKey0000',
 SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET:['whsec','FixtureOnlySyntheticWinnerAuthSecret'].join('_'),
 SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY:read,SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY:write};
function request(action='start',body={},headers={}){
 return new Request(route,{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify({action,roomId,roundId,...body})});
}
function setup({intent=sample,user=actor,initialClaim=claim,reserved=true,same=true,envOverride={},account='acct_1UhWcfL3kS8Xmdg8',after=sample,throws=false}={}){
 let current=intent,reads=0;
 const calls=[];
 const deps={env:{...env,...envOverride},viewer:async()=>user,
  async rpc(name,args){calls.push([name,args]);if(name.includes('reserve'))return reserved;return ++reads===1||same?initialClaim:null;},
  makeStripe(key){return {accounts:{async retrieve(){return {id:account};}},paymentIntents:{
   async retrieve(...args){assert.equal(key,read);calls.push(['retrieve',...args]);return current;},
   async confirm(...args){assert.equal(key,write);calls.push(['confirm',...args]);if(throws)throw Error('provider');current=after;return current;}
  }};}};
 return {calls,async run(...args){return handleAuctionWinnerAuth(request(...args),deps);}};
}
test('only verified exact live winner can read or resume; secret never appears on status or stale scope',async()=>{
 const x=setup(),r=await x.run('status');assert.deepEqual(await r.json(),{state:'authentication_required'});
 assert.equal(r.headers.get('Cache-Control'),'private, no-store');
 assert.equal(r.headers.get('Referrer-Policy'),'no-referrer');
 assert.equal(x.calls.find(c=>c[0]==='retrieve')[1],intentId);
 const y=setup(),ok=await y.run();
 assert.deepEqual(await ok.json(),{state:'authentication_required',clientSecret:secret,publishableKey:env.SOLDKICKS_DIRECT_AUCTION_LIVE_PUBLISHABLE_KEY,stripeAccount:sellerAccount});
 assert.equal(y.calls.filter(c=>c[0]==='confirm').length,0);
 for(const opts of [{user:{id:u(8),email_confirmed_at:'confirmed'}},{user:{...actor,email_confirmed_at:null}},
  {initialClaim:null},{same:false},{envOverride:{VERCEL_ENV:'preview'}},{envOverride:{SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'off'}}]){
  const z=setup(opts),q=await z.run();assert.equal(q.status,404);assert.ok(!(await q.text()).includes(secret));
 }
 const csrf=await x.run('start',{}, {origin:'https://elsewhere.invalid'});assert.equal(csrf.status,404);
 const body=await x.run('start',{paymentMethodId});assert.equal(body.status,400);
});
test('a rejected off-session card is reconfirmed once with the exact reserved seller-scoped intent and original card',async()=>{
 const x=setup({intent:requiresCard}),r=await x.run();
 assert.equal((await r.json()).clientSecret,secret);
 const [reserve]=x.calls.filter(c=>c[0].includes('reserve'));
 const [confirm]=x.calls.filter(c=>c[0]==='confirm');
 assert.deepEqual(reserve[1],{p_room:roomId,p_round:roundId,p_buyer:actor.id,p_claim:claimKey,p_intent:intentId,p_key:reserve[1].p_key});
 assert.match(reserve[1].p_key,/^soldkicks-win-auth-v1-[0-9a-f]{64}$/);
 assert.deepEqual(confirm.slice(1),[intentId,{payment_method:paymentMethodId,off_session:false,use_stripe_sdk:true},
  {stripeAccount:sellerAccount,idempotencyKey:reserve[1].p_key}]);
 const again=setup({intent:requiresCard});await again.run();
 assert.equal(again.calls.find(c=>c[0]==='confirm')[3].idempotencyKey,confirm[3].idempotencyKey);
 const check=setup({intent:requiresCard});assert.deepEqual(await (await check.run('status')).json(),{state:'authentication_required'});
 assert.equal(check.calls.filter(c=>c[0].includes('reserve')||c[0]==='confirm').length,0);
 const success=setup({intent:requiresCard,after:{...sample,status:'succeeded',amount_received:1400}});
 assert.deepEqual(await (await success.run()).json(),{state:'awaiting_confirmation'});
});
test('decline, ambiguity, wrong card/account, no reserve and unsupported next action fail closed',async()=>{
 for(const opts of [{intent:{...requiresCard,last_payment_error:{code:'card_declined',decline_code:'insufficient_funds'}}},
  {intent:{...requiresCard,last_payment_error:{code:'authentication_required',payment_method:'pm_OtherCard'}}},
  {intent:{...sample,application_fee_amount:99}},{intent:{...sample,livemode:false}},
  {intent:{...sample,confirmation_method:'manual'}},{intent:{...sample,next_action:{type:'redirect_to_url'}}},
  {intent:{...sample,client_secret:'pi_other_secret_fakeFake'}},{intent:{...sample,payment_method:'pm_AnotherCard'}},
  {intent:requiresCard,reserved:false},
  {intent:requiresCard,account:'acct_OtherBusiness'}]){
  const x=setup(opts),r=await x.run();assert.equal(r.status,409);assert.equal(x.calls.filter(c=>c[0]==='confirm').length,0);
  assert.ok(!(await r.text()).includes(secret));
 }
 const broken=setup({intent:requiresCard,throws:true});
 assert.deepEqual(await (await broken.run()).json(),{state:'payment_review'});
});

test('same combined production gate and independent credential lanes are required before lookup',async()=>{
 assert.equal(hasLiveWinnerAuthScope(env),true);
 for(const delta of [
  {SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'verify'},{SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'off'},
  {SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY:undefined},
  {SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY:read},
  {SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY:env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY},
  {SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY:read},
  {SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET:env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET},
  {SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:'acct_UnrelatedSeller'},
 ]){
  const x=setup({envOverride:delta,intent:requiresCard});
  assert.equal(hasLiveWinnerAuthScope({...env,...delta}),false);
  assert.equal((await x.run()).status,404);assert.deepEqual(x.calls,[]);
 }
});
