import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMultiSellerAuctionRouting} from '../src/lib/soldkicks-multi-seller-auction-routing.mjs';

const [roomId,roundId,sellerA,sellerB]=[1,2,3,4].map(n=>`${n}0000000-0000-4000-8000-000000000000`);
const platform='acct_1UhWcfL3kS8Xmdg8';
const scope='soldkicks_live_direct_marketplace_v1';
const ids=new Map([[sellerA,'acct_SyntheticA'],[sellerB,'acct_SyntheticB']]);
const binding=id=>({sellerId:id,accountId:ids.get(id),kind:'independent',scope,approved:true,tradeAllowed:true});
const account=id=>({id:ids.get(id),type:'standard',country:'US',charges_enabled:true,payouts_enabled:true,details_submitted:true,
  metadata:{profile_id:id,soldkicks_direct_scope:scope},capabilities:{card_payments:'active',transfers:'active'},
  controller:{stripe_dashboard:{type:'full'},requirement_collection:'stripe',fees:{payer:'account'},losses:{payments:'stripe'}},
  requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}});
function fixture(overrides={}){
  const calls=[];
  const gate=buildMultiSellerAuctionRouting({
    readVerifiedSeller:async()=>({id:sellerA,emailVerified:true,isAnonymous:false}),
    readSellerBinding:async id=>binding(id),
    readFrozenAuctionSeller:async()=>({roomId,roundId,sellerId:sellerB,accountId:ids.get(sellerB),immutable:true,kind:'independent'}),
    readLiveAccount:async id=>{calls.push(id);return {livemode:true,platformAccountId:platform,
      account:account(id===ids.get(sellerA)?sellerA:sellerB)};},...overrides,
  });
  return {gate,calls};
}
test('verified seller eligibility returns only status while a non-browser auction uses its exact second seller',async()=>{
  const f=fixture();
  assert.deepEqual(await f.gate.eligibility({sellerId:sellerB}),{state:'eligible',paymentsEnabled:false});
  assert.deepEqual(await f.gate.resolveAuction({roomId,roundId,sellerId:sellerA,accountId:platform}),
    {state:'eligible',paymentsEnabled:false,sellerId:sellerB,sellerAccount:ids.get(sellerB),commissionBasisPoints:700});
  assert.deepEqual(f.calls,[ids.get(sellerA),ids.get(sellerB)]);
});
test('unverified, absent binding, official, wrong room, stale account and mutable auctions do not call Stripe',async()=>{
  const cases=[
    [fixture({readVerifiedSeller:async()=>({id:sellerA,emailVerified:false,isAnonymous:false})}),'eligibility'],
    [fixture({readSellerBinding:async()=>null}),'resolveAuction'],
    [fixture({readSellerBinding:async()=>({...binding(sellerB),accountId:ids.get(sellerA)})}),'resolveAuction'],
    ...[{roomId:roundId},{immutable:false},{kind:'official'},{accountId:platform}].map(change=>[fixture({
      readFrozenAuctionSeller:async()=>({roomId,roundId,sellerId:sellerB,accountId:ids.get(sellerB),immutable:true,kind:'independent',...change}),
    }),'resolveAuction']),
  ];
  for(const [f,method] of cases){
    assert.deepEqual(await f.gate[method]({roomId,roundId}),{state:'unavailable',paymentsEnabled:false});
    assert.deepEqual(f.calls,[]);
  }
});
test('capability, controller, requirements, connected metadata and provider provenance are explicit gates',async()=>{
  for(const [change,state] of [
    [{payouts_enabled:false},'capabilities_pending'],
    [{capabilities:{card_payments:'active'}},'capabilities_pending'],
    [{type:'express'},'incompatible_account'],
    [{controller:{...account(sellerA).controller,fees:{payer:'application'}}},'incompatible_account'],
    [{requirements:{...account(sellerA).requirements,pending_verification:['document']}},'verification_required'],
    [{requirements:null},'verification_required'],
    [{metadata:{profile_id:sellerB,soldkicks_direct_scope:scope}},'unavailable'],
  ]){
    const f=fixture({readLiveAccount:async()=>({platformAccountId:platform,livemode:true,account:{...account(sellerA),...change}})});
    assert.deepEqual(await f.gate.eligibility(),{state,paymentsEnabled:false});
  }
  for(const change of [{livemode:false},{platformAccountId:'acct_NotOurPlatform'}]){
    const f=fixture({readLiveAccount:async()=>({platformAccountId:platform,livemode:true,account:account(sellerA),...change})});
    assert.deepEqual(await f.gate.eligibility(),{state:'unavailable',paymentsEnabled:false});
  }
});
