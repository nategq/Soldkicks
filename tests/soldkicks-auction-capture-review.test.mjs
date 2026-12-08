import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {handleAuctionCaptureReview as handle} from '../src/lib/soldkicks-auction-capture-review.mjs';
const origin='https://soldkicks.com',url=origin+'/api/admin/auction-capture-review';
const uuid=x=>'00000000-0000-4000-8000-'+String(x).padStart(12,'0');
const owner={id:uuid(1),email:'owner@example.invalid',email_confirmed_at:'2026-12-08T00:00:00Z'};
const sellerAccount='acct_1Uk6uMQ6vSdwFPCm',roundId=uuid(2),claimKey=uuid(3),intentId='pi_SyntheticPaid',refundId='re_SyntheticRefund';
const env={VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',NEXT_PUBLIC_APP_URL:origin,
 SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:owner.id,SOLDKICKS_DIRECT_AUCTION_OPERATOR_REVIEW:'enabled',
 SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY:'rk_live_'+randomBytes(18).toString('hex')};
const request=(body={roundId,refundId},opts={})=>new Request(url,{method:'POST',headers:{origin,'content-type':'application/json',...opts},body:JSON.stringify(body)});
function scenario({actor=owner,row={},pi={},charge={},refund={},refundCount=1,result='recorded',envDelta={}}={}){
 const calls=[];
 const deps={env:{...env,...envDelta},viewer:async()=>actor,async rpc(name,args){
  calls.push([name,args]);
  if(name.includes('list'))return [{roundId,grossCents:1400,createdAt:'2026-12-08T00:00:00Z',state:'pending',customer_email:'secret@example.invalid'}];
  if(name.includes('read'))return {roundId,claimKey,intentId,sellerAccount,grossCents:1400,feeCents:98,state:'pending',...row};
  return result;
 },makeStripe(){
  return {accounts:{async retrieve(){calls.push(['platform']);return {id:'acct_1UhWcfL3kS8Xmdg8'};}},
   paymentIntents:{async retrieve(intent,opts,scope){calls.push(['intent',intent,opts,scope]);return {
    id:intentId,livemode:true,status:'succeeded',currency:'usd',amount:1400,amount_received:1400,application_fee_amount:98,
    metadata:{soldkicks_auction_round:roundId,soldkicks_auction_claim:claimKey},
    latest_charge:{id:'ch_SyntheticCharge',payment_intent:intentId,livemode:true,currency:'usd',paid:true,captured:true,
     disputed:false,refunded:true,amount_captured:1400,amount_refunded:1400,...charge},...pi};}},
   refunds:{async list(q,scope){calls.push(['refunds',q,scope]);return {has_more:false,data:Array(refundCount).fill({
    id:refundId,status:'succeeded',currency:'usd',amount:1400,charge:'ch_SyntheticCharge',payment_intent:intentId,...refund})};}}};
 }};
 return {deps,calls};
}
test('production-only owner review is gated before database or Stripe; cross-origin submissions are rejected',async()=>{
 for(const opts of [{actor:{...owner,id:uuid(9)}},{actor:{...owner,email_confirmed_at:null}},{envDelta:{VERCEL_ENV:'preview'}},
  {envDelta:{SOLDKICKS_DIRECT_AUCTION_OPERATOR_REVIEW:'disabled'}}]){
  const x=scenario(opts);assert.equal((await handle(request(),x.deps)).status,404);assert.deepEqual(x.calls,[]);
 }
 const x=scenario();
 assert.equal((await handle(request(undefined,{origin:'https://example.invalid'}),x.deps)).status,404);
 assert.equal((await handle(request({roundId,refundId,sellerAccount}),x.deps)).status,400);
 assert.deepEqual(x.calls,[]);
});
test('owner queue discards any extra fields and allows no Stripe call',async()=>{
 const x=scenario();const r=await handle(new Request(url),x.deps);
 assert.equal(r.headers.get('Cache-Control'),'private, no-store');
 assert.deepEqual((await r.json()).items,[{roundId,grossCents:1400,createdAt:'2026-12-08T00:00:00Z',state:'pending'}]);
 assert.equal(x.calls.length,1);
});
test('paid moderation resolution only records exact independently verified seller refund; idempotent',async()=>{
 for(const state of ['recorded','duplicate']){
  const x=scenario({result:state});const r=await handle(request(),x.deps);assert.deepEqual(await r.json(),{state});
  assert.deepEqual(x.calls.map(y=>y[0]),['soldkicks_auction_read_quarantined_capture','platform','intent','refunds','soldkicks_auction_record_quarantined_refund']);
  assert.deepEqual(x.calls[2][3],{stripeAccount:sellerAccount});
  assert.deepEqual(x.calls[3][2],{stripeAccount:sellerAccount});
  assert.equal(x.calls[4][1].p_evidence.refundId,refundId);
 }
});
test('wrong seller, Stripe fee mismatch, disputes, and partial or split refunds never record evidence',async()=>{
 for(const change of [{row:{sellerAccount:'acct_other'}},{pi:{application_fee_amount:99}},{charge:{disputed:true}},
  {refund:{amount:1300}},{refund:{status:'pending'}},{refund:{charge:'ch_other'}},{refundCount:2}]){
  const x=scenario(change);assert.equal((await handle(request(),x.deps)).status,409);
  assert.equal(x.calls.some(y=>y[0]==='soldkicks_auction_record_quarantined_refund'),false);
 }
});
test('primary operator requires exact admin identity, isolated opt-in and private enrollment, never merchant privileges',async()=>{
 const pilot={id:'f15640dd-29a2-41d7-b095-53af68694072',email:'pilot-operator@example.test',email_confirmed_at:'2026-12-08T00:00:00Z'};
 const path=origin+'/api/seller/auction-capture-review';
 const pilotEnv={SOLDKICKS_DIRECT_AUCTION_PILOT_OPERATOR_REVIEW:'enabled',SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:pilot.id,SOLDKICKS_DIRECT_AUCTION_OPERATOR_REVIEW:'disabled'};
 const scoped=({actor=pilot,dbAllowed=true,envDelta={}}={})=>{
  const x=scenario({actor,envDelta:{...pilotEnv,...envDelta}});
  const original=x.deps.rpc;
  x.deps.pilotSeller=true;
  x.deps.rpc=async(name,args)=>{
   if(name==='soldkicks_auction_is_pilot_capture_operator'){x.calls.push([name,args]);return dbAllowed;}
   return original(name,args);
  };
  return x;
 };
 for(const opts of [{actor:owner},{actor:{...pilot,id:'9ed2292f-23c8-45e7-befd-1af15b9d43f6'}},{actor:{...pilot,email_confirmed_at:null}},
  {envDelta:{SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:owner.id}},
  {envDelta:{VERCEL_ENV:'preview'}},{envDelta:{SOLDKICKS_DIRECT_AUCTION_PILOT_OPERATOR_REVIEW:'disabled'}}]){
  const x=scoped(opts);assert.equal((await handle(new Request(path),x.deps)).status,404);assert.deepEqual(x.calls,[]);
 }
 const stale=scoped({dbAllowed:false});assert.equal((await handle(new Request(path),stale.deps)).status,404);
 assert.equal(stale.calls.length,1);
 const x=scoped();assert.equal((await handle(new Request(path),x.deps)).status,200);
 assert.equal(x.calls[0][1].p_actor,pilot.id);
 assert.equal(x.calls.length,2);
 assert.equal((await handle(new Request(url),x.deps)).status,404);
 const existingOwnerAdmin=scenario({actor:pilot,envDelta:{SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:pilot.id}});
 assert.equal((await handle(new Request(url),existingOwnerAdmin.deps)).status,200);
 const unauthorizedAdmin=scenario({actor:pilot});
 assert.equal((await handle(new Request(url),unauthorizedAdmin.deps)).status,404);
 assert.deepEqual(unauthorizedAdmin.calls,[]);
});
