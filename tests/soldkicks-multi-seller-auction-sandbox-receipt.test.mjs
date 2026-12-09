import test from 'node:test';
import assert from 'node:assert/strict';
import {readMultiSellerSandboxReceipt as run} from '../src/lib/soldkicks-multi-seller-auction-sandbox-receipt.mjs';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [roomId,roundId,buyerId,sellerId,orderId,claimKey]=[1,2,3,4,5,6].map(uuid);
const platform='acct_1UhOA1LgC2aFSiLC',sellerAccount='acct_SeparateSandboxFixture',
 origin='https://soldkicks-jh52ktvd5-extra-a4a9.vercel.app',
 path=origin+'/api/live/direct-auction-sandbox/receipt?roomId='+roomId+'&roundId='+roundId;
const intentId='pi_MultiFixture123',paymentMethodId='pm_MultiFixture123',customerId='cus_MultiFixture123';
const evidence={roomId,roundId,buyerId,sellerId,orderId,claimKey,sellerAccount,intentId,paymentMethodId,customerId,grossCents:1400,feeCents:98};
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',VERCEL_URL:origin.slice(8),STRIPE_MODE:'test',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:platform,SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:'rk_test_FixtureReceiptKeyNoPayment123',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_RECEIPTS:'rehearsal'};
const auth={id:buyerId,email_confirmed_at:'verified',is_anonymous:false};
const target='https://pay.stripe.com/receipts/payment/SyntheticReceiptOnly';
const charge={id:'ch_MultiFixture123',object:'charge',payment_intent:intentId,livemode:false,status:'succeeded',
 currency:'usd',amount_captured:1400,paid:true,captured:true,disputed:false,refunded:false,amount_refunded:0,
 customer:customerId,payment_method:paymentMethodId,payment_method_details:{type:'card'},receipt_url:target};
const i={id:intentId,object:'payment_intent',livemode:false,status:'succeeded',currency:'usd',capture_method:'automatic',
 amount:1400,amount_received:1400,amount_capturable:0,application_fee_amount:98,customer:customerId,payment_method:paymentMethodId,
 metadata:{soldkicks_auction_round:roundId,soldkicks_auction_claim:claimKey},latest_charge:charge};
function context({actor=auth,row=evidence,delta={},provider={},chargeDelta={},stripePlatform=platform}={}){
 const calls=[];
 return {calls,env:{...env,...delta},viewer:async()=>actor,
  async rpc(...args){calls.push(args);return row;},
  makeStripe(){return {accounts:{retrieve:async()=>({id:stripePlatform})},paymentIntents:{
   async retrieve(...args){calls.push(args);return {...i,latest_charge:{...charge,...chargeDelta},...provider};},
  }};},
 };
}
test('exact verified winner redirects to paid test receipt with no personal data body',async()=>{
 const x=context(),r=await run(new Request(path),x);
 assert.equal(r.status,303);assert.equal(r.headers.get('Location'),target);
 assert.equal(r.headers.get('Cache-Control'),'private, no-store');
 assert.equal(r.headers.get('Referrer-Policy'),'no-referrer');
 assert.equal(await r.text(),'');
 assert.deepEqual(x.calls[0],['soldkicks_auction_multi_test_winner_receipt',{
  p_platform:platform,p_origin:origin,p_room:roomId,p_round:roundId,p_buyer:buyerId,
 }]);
 assert.deepEqual(x.calls[1],[intentId,{expand:['latest_charge']},{stripeAccount:sellerAccount}]);
});
test('wrong Preview, unsigned actor, losing bidder, host, mismatched DB and malformed locators fail closed',async()=>{
 for(const o of [{delta:{VERCEL_ENV:'production'}},{delta:{VERCEL_GIT_COMMIT_REF:'wrong-branch'}},
  {delta:{SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_RECEIPTS:'off'}},{delta:{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}},
  {actor:null},{actor:{...auth,email_confirmed_at:null}},{actor:{...auth,is_anonymous:true}}]){
  const x=context(o);assert.equal((await run(new Request(path),x)).status,404);assert.equal(x.calls.length,0);
 }
 for(const o of [{actor:{...auth,id:uuid(8)}},{actor:{...auth,id:sellerId}},{row:null},
  {row:{...evidence,roomId:uuid(8)}},{row:{...evidence,grossCents:1399,feeCents:99}}]){
  const x=context(o);assert.equal((await run(new Request(path),x)).status,404);assert.equal(x.calls.length,1);
 }
 for(const req of [new Request(path+'&roundId='+roundId),new Request(path,{method:'POST'}),new Request(path.replace(origin,'https://soldkicks.com'))]){
  const x=context();assert.equal((await run(req,x)).status,404);assert.equal(x.calls.length,0);
 }
});
test('unpaid, production, disputed, refunded or foreign provider evidence cannot return a receipt',async()=>{
 for(const o of [{stripePlatform:'acct_AnotherPlatform'},{provider:{livemode:true}},{provider:{status:'requires_action'}},
  {provider:{payment_method:'pm_InconsistentCard'}},{provider:{application_fee_amount:99}},
  {chargeDelta:{amount_refunded:1}},{chargeDelta:{disputed:true}},{chargeDelta:{livemode:true}},
  {chargeDelta:{receipt_url:'https://pay.stripe.com.example.test/receipts/payment/fake'}},
  {chargeDelta:{receipt_url:'https://pay.stripe.com/not-a-receipt'}}]){
  const r=await run(new Request(path),context(o));assert.equal(r.status,404);assert.equal(r.headers.has('Location'),false);
 }
});
