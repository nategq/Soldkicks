import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planAuctionBidAuthorization,planAuctionWinnerCapture,reconcileAuctionCapture} from '../src/lib/seller-direct-auction-sandbox.mjs';
const seller='acct_FAKESELLER';
const env={VERCEL_ENV:'preview',STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  SOLDKICKS_CONNECT_DIRECT_SANDBOX:'enabled',SOLDKICKS_DIRECT_AUCTION_SANDBOX:'enabled',
  SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_test_FIXTURE123',SOLDKICKS_CONNECT_SANDBOX_SELLER:seller};
const account={id:seller,country:'US',charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'},
  controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}}};
const bid={id:'00000000-0000-0000-0000-000000000001',auctionId:'00000000-0000-0000-0000-000000000002',
  bidderId:'00000000-0000-0000-0000-000000000003',isOfficial:false,livemode:false,currency:'usd',
  sellerAccountId:seller,amountCents:10005,intentId:'pi_FIXTURE',paymentMethodId:'pm_FIXTURE',stripeCustomerId:'cus_FIXTURE'};
const paymentMethod={id:bid.paymentMethodId,type:'card',livemode:false,customer:bid.stripeCustomerId};
const args={account,bid,paymentMethod,env,lockedWinnerBidId:bid.id};
const authorization=planAuctionBidAuthorization(args);
const intent={...authorization.params,payment_method:bid.paymentMethodId,id:bid.intentId,livemode:false,
  status:'requires_capture',amount_capturable:bid.amountCents,amount_received:0};
const event={type:'payment_intent.succeeded',account:seller,livemode:false,data:{object:{id:bid.intentId}}};
const paid={...intent,status:'succeeded',amount_received:bid.amountCents,amount_capturable:0};
test('authorization is seller scoped, manual capture, no transfer, integer 7%',()=>{
  assert.equal(authorization.options.stripeAccount,seller);
  assert.equal(authorization.params.application_fee_amount,700);
  assert.equal(authorization.params.capture_method,'manual');
  assert.equal(authorization.params.transfer_data,undefined);
});
for(const [label,overrides] of [
  ['production',{env:{...env,VERCEL_ENV:'production'}}],
  ['live key',{env:{...env,SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_live_FIXTURE123'}}],
  ['wrong account',{account:{...account,id:'acct_ANOTHER'}}],
  ['seller losses payable by platform',{account:{...account,controller:{...account.controller,losses:{payments:'application'}}}}],
  ['wrong payment method customer',{paymentMethod:{...paymentMethod,customer:'cus_OTHER'}}],
  ['Official Drops',{bid:{...bid,isOfficial:true}}],
]) test('authorization rejects '+label,()=>assert.throws(()=>planAuctionBidAuthorization({...args,...overrides})));
test('capture uses same seller, exact authorized amount and 7% application fee',()=>{
  const plan=planAuctionWinnerCapture({...args,intent});
  assert.deepEqual(plan.params,{amount_to_capture:10005,application_fee_amount:700});
  assert.equal(plan.options.stripeAccount,seller);
  assert.deepEqual(plan,planAuctionWinnerCapture({...args,intent}));
});
for(const [label,overrides] of [
  ['not selected',{lockedWinnerBidId:'different'}],
  ['partial authorization',{intent:{...intent,amount_capturable:10000}}],
  ['changed fee',{intent:{...intent,application_fee_amount:699}}],
  ['missing authorization',{intent:{...intent,status:'requires_action'}}],
  ['destination charge',{intent:{...intent,transfer_data:{destination:seller}}}],
]) test('capture rejects '+label,()=>assert.throws(()=>planAuctionWinnerCapture({...args,intent,...overrides})));
test('only matched succeeded event awards the slot',()=>{
  assert.deepEqual(reconcileAuctionCapture({...args,event,intent:paid}),{status:'paid',award:true});
});
test('wrong seller, wrong mode, or wrong amount never awards',()=>{
  for(const opts of [{event:{...event,account:'acct_ANOTHER'}},{event:{...event,livemode:true}},
    {intent:{...paid,amount_received:1}},{intent:{...paid,on_behalf_of:seller}}]) {
    assert.equal(reconcileAuctionCapture({...args,event,intent:paid,...opts}).award,false);
  }
});
test('fall back only after final confirmed canceled payment; no automatic second charge',()=>{
  const failed=reconcileAuctionCapture({...args,event:{...event,type:'payment_intent.canceled'},intent:{...intent,status:'canceled'}});
  assert.deepEqual(failed,{status:'failed',award:false,sellerAction:'offer_restart_or_relist'});
  const uncertain=reconcileAuctionCapture({...args,event:{...event,type:'payment_intent.payment_failed'},intent:{...intent,status:'requires_payment_method'}});
  assert.deepEqual(uncertain,{status:'reconcile',award:false});
});
