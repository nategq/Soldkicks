import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import * as holds from '../src/lib/soldkicks-multi-seller-auction-live-entry-holds.mjs';
const {processMultiSellerEntryHoldCleanup}=holds;
const U=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const account='acct_SellerFixture';
function fixture({status='requires_capture',wrongPlatform=false,finish=true,rows}={}){
 const row={roundId:U(1),buyerId:U(2),consentId:U(3),attemptKey:U(4),sellerAccount:account,customerId:'cus_Fixture',
  paymentMethodId:'pm_Fixture',intentId:'pi_Fixture',confirmUntil:'2026-12-09T00:00:00Z',entryExpired:true};
 const calls=[];
 const charge={id:'ch_Fixture',object:'charge',livemode:true,payment_intent:row.intentId,amount:1000,currency:'usd',
   captured:false,amount_captured:0,payment_method_details:{type:'card'},payment_method:row.paymentMethodId,status:'succeeded'};
 const i={id:row.intentId,object:'payment_intent',livemode:true,amount:1000,currency:'usd',capture_method:'manual',
   amount_received:0,payment_method_types:['card'],customer:row.customerId,payment_method:row.paymentMethodId,
   amount_capturable:status==='requires_capture'?1000:0,status,
   metadata:{sk_auction_verification:'multi_seller_live',sk_round:row.roundId,sk_buyer:row.buyerId,
     sk_consent:row.consentId,sk_attempt:row.attemptKey},
   latest_charge:status==='requires_confirmation'?null:charge};
 const check=a=>assert.equal(a.stripeAccount,account);
 const stripe={accounts:{async retrieve(){return {id:wrongPlatform?'acct_WrongFixture':'acct_1UhWcfL3kS8Xmdg8'};}},paymentIntents:{
   async create(){throw Error('Setup-only bidding must never create an entry hold');},
   async confirm(){throw Error('Setup-only bidding must never confirm an entry hold');},
   async retrieve(pi,p,a){check(a);assert.equal(pi,i.id);assert.deepEqual(p.expand,['latest_charge']);return {...i};},
   async cancel(pi,p,a){check(a);assert.equal(pi,i.id);assert.match(a.idempotencyKey,/-release$/);
     i.status='canceled';i.amount_capturable=0;calls.push('cancel');return {...i};
   },
   async capture(){throw Error('Entry hold must never capture');},
 }};
 const rpc=async(n,p)=>{
   const name=n.replace('soldkicks_auction_multi_live_','');calls.push(name);
   if(name==='list_entry_hold_cleanup')return rows??[{...row}];
   if(name==='finish_entry_hold_cleanup'){
     assert.equal(p.p_attempt,row.attemptKey);assert.equal(p.p_intent,row.intentId);
     assert.equal(i.status,'canceled');assert.equal(i.amount_received,0);return finish;
   }
   throw Error('Bad RPC: '+name);
 };
 return {calls,stripe,rpc};
}
test('no entry-hold creation surface remains: cleanup is the only export and no PaymentIntent is created',()=>{
 assert.deepEqual(Object.keys(holds),['processMultiSellerEntryHoldCleanup']);
 assert.equal(holds.releaseMultiSellerEntryBeforeBid,undefined);
 const source=readFileSync(new URL('../src/lib/soldkicks-multi-seller-auction-live-entry-holds.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(source,/paymentIntents\.(create|confirm|capture)/);
 assert.doesNotMatch(source,/reserve_entry_hold|bind_entry_hold|record_entry/);
});
test('cleanup releases a legacy held intent and finishes it, with no creation or bid writes',async()=>{
 const x=fixture();
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(x),{state:'complete'});
 assert.deepEqual(x.calls,['list_entry_hold_cleanup','cancel','finish_entry_hold_cleanup']);
});
test('cleanup releases a legacy unconfirmed intent instead of confirming it',async()=>{
 const x=fixture({status:'requires_confirmation'});
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(x),{state:'complete'});
 assert.deepEqual(x.calls,['list_entry_hold_cleanup','cancel','finish_entry_hold_cleanup']);
});
test('cleanup finishes an already-canceled legacy hold without another cancel',async()=>{
 const x=fixture({status:'canceled'});
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(x),{state:'complete'});
 assert.deepEqual(x.calls,['list_entry_hold_cleanup','finish_entry_hold_cleanup']);
});
test('cleanup is complete with nothing legacy left, and review on wrong platform, malformed rows, or unfinished finish',async()=>{
 const empty=fixture({rows:[]});
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(empty),{state:'complete'});
 assert.deepEqual(empty.calls,['list_entry_hold_cleanup']);
 const wrong=fixture({wrongPlatform:true});
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(wrong),{state:'review'});
 assert.deepEqual(wrong.calls,['list_entry_hold_cleanup']);
 const malformed=fixture({rows:[{intentId:'pi_Fixture'}]});
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(malformed),{state:'review'});
 const unfinished=fixture({finish:false});
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(unfinished),{state:'review'});
 assert.deepEqual(unfinished.calls,['list_entry_hold_cleanup','cancel','finish_entry_hold_cleanup']);
});
