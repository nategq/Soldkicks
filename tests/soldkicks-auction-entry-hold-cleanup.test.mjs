import test from 'node:test';
import assert from 'node:assert/strict';
import {processEntryHoldCleanup} from '../src/lib/soldkicks-auction-entry-hold-cleanup.mjs';
import {pilotSellerAccount,productionConnectPlatform} from '../src/lib/soldkicks-auction-worker-http.mjs';

const uuid=n=>'00000000-0000-4000-8000-00000000000'+n;
const row={roundId:uuid(1),buyerId:uuid(2),consentId:uuid(3),attemptKey:uuid(4),sellerAccount:pilotSellerAccount,
  customerId:'cus_ExactBuyer',paymentMethodId:'pm_ExactBuyerCard',intentId:'pi_ExactHold',entryExpired:true};
const intent={id:row.intentId,object:'payment_intent',livemode:true,amount:1000,currency:'usd',amount_received:0,
  capture_method:'manual',customer:row.customerId,payment_method:row.paymentMethodId,payment_method_types:['card'],
  metadata:{sk_auction_verification:'pilot_live',sk_round:row.roundId,sk_consent:row.consentId,
    sk_buyer:row.buyerId,sk_attempt:row.attemptKey},status:'requires_capture',amount_capturable:1000,
  latest_charge:{id:'ch_ExactManual',object:'charge',livemode:true,payment_intent:row.intentId,amount:1000,currency:'usd',
    captured:false,amount_captured:0,payment_method_details:{type:'card'},payment_method:row.paymentMethodId,status:'succeeded'}};
const canceled={...intent,status:'canceled',payment_method:null,amount_capturable:0};
function fixture(observations,rows=[row],platform=productionConnectPlatform){
 const calls=[];
 const stripe={accounts:{async retrieve(arg){assert.equal(arg,null);return {id:platform};}},paymentIntents:{
  async retrieve(id,options,scope){calls.push('read');assert.deepEqual([id,options,scope],
    [row.intentId,{expand:['latest_charge']},{stripeAccount:pilotSellerAccount}]);return observations.shift();},
  async cancel(id,body,scope){calls.push('cancel');assert.deepEqual([id,body,scope],[row.intentId,{},
    {stripeAccount:pilotSellerAccount,idempotencyKey:'sk-entry-v1-'+row.attemptKey+'-release'}]);
    throw Error('Simulated lost cancellation response');},
 }};
 async function rpc(name,args){
  if(name==='soldkicks_auction_list_entry_hold_cleanup'){assert.deepEqual(args,{p_limit:3});return rows;}
  assert.equal(name,'soldkicks_auction_finish_entry_hold_cleanup');
  assert.deepEqual(args,{p_attempt:row.attemptKey,p_intent:row.intentId});
  calls.push('finish');return true;
 }
 return {run:()=>processEntryHoldCleanup({stripe,rpc}),calls};
}
test('committed orphan authorization canceled with same key; Stripe timeout requires a fresh exact zero-capture read',async()=>{
 const f=fixture([intent,canceled]);assert.deepEqual(await f.run(),{state:'complete'});
 assert.deepEqual(f.calls,['read','cancel','read','finish']);
 const stale=fixture([intent,intent]);assert.deepEqual(await stale.run(),{state:'review'});
 assert.deepEqual(stale.calls,['read','cancel','read']);
 const replay=fixture([canceled]);assert.deepEqual(await replay.run(),{state:'complete'});
 assert.deepEqual(replay.calls,['read','finish']);
});
test('unfunded unconfirmed bound intent is tidied after expiry even without charge',async()=>{
 const bare={...intent,status:'requires_confirmation',amount_capturable:0,latest_charge:null};
 const f=fixture([bare,{...canceled,latest_charge:null}]);
 assert.deepEqual(await f.run(),{state:'complete'});
 assert.deepEqual(f.calls,['read','cancel','read','finish']);
 const notExpired=fixture([bare],[{...row,entryExpired:false}]);
 assert.deepEqual(await notExpired.run(),{state:'complete'});
 assert.deepEqual(notExpired.calls,['read']);
});
test('never cancels or records capture, non-entry winners, wrong seller/customer/method, or ambiguity',async()=>{
 for(const current of [
   {...intent,capture_method:'automatic'}, {...intent,amount_received:1000}, {...intent,livemode:false},
   {...intent,status:'processing'}, {...intent,customer:'cus_OtherBuyer'},
   {...intent,metadata:{...intent.metadata,soldkicks_auction_claim:uuid(7)}},
   {...intent,metadata:{...intent.metadata,sk_buyer:uuid(7)}},
   {...intent,latest_charge:{...intent.latest_charge,captured:true}},
   {...intent,latest_charge:{...intent.latest_charge,payment_method:'pm_OtherCard'}},
 ]){
  const f=fixture([current]);assert.deepEqual(await f.run(),{state:'review'});assert.deepEqual(f.calls,['read']);
 }
 for(const f of [fixture([intent],[{...row,sellerAccount:'acct_OtherSeller'}]),
  fixture([intent],[row],'acct_OtherPlatform'),fixture([intent],[row,row])]){
  assert.deepEqual(await f.run(),{state:'review'});assert.deepEqual(f.calls,[]);
 }
});
