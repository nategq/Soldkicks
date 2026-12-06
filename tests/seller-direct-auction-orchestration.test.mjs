import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planAuctionBidAuthorization} from '../src/lib/seller-direct-auction-sandbox.mjs';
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
import {submitFundedAuctionBid,captureFundedAuctionWinner,settleFundedAuctionWinner} from '../src/lib/seller-direct-auction-orchestration.mjs';
const {id:bidId,auctionId:roundId,intentId}=bid;
function harness(){
  const calls=[];
  const claim={bid,lockedWinnerBidId:bid.id,lease:'test-lease'};
  const ctx={...args,roundId,claim,
    repo:{
      reserve:async()=>{calls.push('reserve');return {state:'reserved'};},
      bindIntent:async(id,pi)=>{assert.equal(id,bidId);assert.equal(pi,intentId);calls.push('bind');return true;},
      finalizeAuthorization:async(input)=>{calls.push('finalize');return {state:input.authorized?'accepted':'release_queued'};},
      claimWinner:async(id)=>{assert.equal(id,roundId);calls.push('claim');return claim;},
      recordCaptureSubmitted:async()=>{calls.push('record');},
      reconcileWinner:async()=>{calls.push('reconcile');return true;},
    },
    provider:{
      create:async(params,opts)=>{assert.equal(opts.stripeAccount,seller);calls.push('create');return {...intent,...params,status:'requires_confirmation',amount_capturable:0};},
      confirm:async(id,params,opts)=>{assert.equal(opts.stripeAccount,seller);calls.push('confirm');return intent;},
      retrieve:async(id,opts)=>{assert.equal(opts.stripeAccount,seller);calls.push('retrieve');return intent;},
      capture:async(id,params,opts)=>{assert.equal(opts.stripeAccount,seller);assert.equal(opts.idempotencyKey,'sk-auction-capture-'+bid.id);calls.push('capture');return paid;},
    }
  };
  return {ctx,calls};
}
test('binds durable intent before bank authorization and only acknowledges commit',async()=>{
  const {ctx,calls}=harness();
  assert.deepEqual(await submitFundedAuctionBid(ctx),{state:'accepted',award:false});
  assert.deepEqual(calls,['reserve','create','bind','confirm','finalize']);
});
test('does not confirm when intent binding is lost',async()=>{
  const {ctx,calls}=harness();
  ctx.repo.bindIntent=async()=>false;
  assert.equal((await submitFundedAuctionBid(ctx)).state,'reconcile');
  assert.deepEqual(calls,['reserve','create']);
});
test('declined/partial authorizations can only be queued for cleanup, never accepted',async()=>{
  const {ctx}=harness();
  ctx.provider.confirm=async()=>({...intent,amount_capturable:1});
  ctx.repo.finalizeAuthorization=async input=>{assert.equal(input.authorized,false);assert.equal(input.authorizedCents,0);return {state:'release_queued'};};
  assert.equal((await submitFundedAuctionBid(ctx)).state,'not_accepted');
});
test('confirmed hold plus unknown SQL result remains for reconciliation (not canceled)',async()=>{
  const {ctx}=harness();
  ctx.repo.finalizeAuthorization=async()=>{throw new Error('lost response');};
  assert.equal((await submitFundedAuctionBid(ctx)).state,'reconcile');
});
test('late hold can lose the atomic race so no acceptance is announced',async()=>{
  const {ctx}=harness();
  ctx.repo.finalizeAuthorization=async input=>{assert.equal(input.authorized,true);return {state:'release_queued'};};
  assert.equal((await submitFundedAuctionBid(ctx)).state,'not_accepted');
});
test('only leased winner can reach capture and provider success alone never awards',async()=>{
  const {ctx,calls}=harness();
  assert.deepEqual(await captureFundedAuctionWinner(ctx),{state:'reconcile',award:false});
  assert.deepEqual(calls,['claim','retrieve','capture','record']);
  ctx.repo.claimWinner=async()=>null;
  calls.length=0;
  assert.equal((await captureFundedAuctionWinner(ctx)).award,false);
  assert.deepEqual(calls,[]);
});
test('does not retrieve under a wrong seller, capture after success, or touch production',async()=>{
  const {ctx,calls}=harness();
  assert.equal((await captureFundedAuctionWinner({...ctx,env:{...env,VERCEL_ENV:'production'}})).award,false);
  assert.deepEqual(calls,[]);
  ctx.provider.retrieve=async()=>paid;
  assert.equal((await captureFundedAuctionWinner(ctx)).award,false);
  assert.deepEqual(calls,['claim']);
  ctx.claim.bid={...bid,sellerAccountId:'acct_OTHER'};
  calls.length=0;
  assert.equal((await captureFundedAuctionWinner(ctx)).award,false);
  assert.deepEqual(calls,['claim']);
});
test('exact verified payment awards only if atomic compare and set commits',async()=>{
  const {ctx}=harness();
  assert.deepEqual(await settleFundedAuctionWinner({...ctx,verifiedEvent:event,intent:paid}),{status:'paid',state:'paid',award:true});
  ctx.repo.reconcileWinner=async()=>false;
  assert.equal((await settleFundedAuctionWinner({...ctx,verifiedEvent:event,intent:paid})).award,false);
});
test('capture safely unlocks restart if the exact bound intent expired before a lease existed',async()=>{
  const {ctx,calls}=harness();
  ctx.provider.retrieve=async(_id,opts)=>{
    assert.equal(opts.stripeAccount,seller);
    return {...intent,status:'canceled',amount_capturable:0};
  };
  assert.deepEqual(await captureFundedAuctionWinner(ctx),{state:'failed',award:false,sellerAction:'offer_restart_or_relist'});
  assert.deepEqual(calls,['claim','reconcile']);
  calls.length=0;
  ctx.provider.retrieve=async()=>({...intent,status:'canceled',amount_capturable:0,amount_received:1});
  assert.deepEqual(await captureFundedAuctionWinner(ctx),{state:'reconcile',award:false});
  assert.deepEqual(calls,['claim']);
});
test('definitive Stripe decline only rejects after recovering exact no-funds evidence',async()=>{
  const {ctx}=harness();
  ctx.provider.confirm=async()=>{throw Object.assign(new Error('declined'),{code:'card_declined'});};
  ctx.provider.retrieve=async()=>({...intent,status:'requires_payment_method',amount_capturable:0,payment_method:null});
  assert.deepEqual(await submitFundedAuctionBid(ctx),{state:'not_accepted',award:false});
});
