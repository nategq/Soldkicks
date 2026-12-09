import assert from 'node:assert/strict';
import {test} from 'node:test';
import {processMultiSellerEntryHoldCleanup,releaseMultiSellerEntryBeforeBid} from '../src/lib/soldkicks-multi-seller-auction-live-entry-holds.mjs';
const U=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const account='acct_SellerFixture';
const now=()=>0;
function fixture({binding=true,afterConfirmFail=false,state='requires_confirmation',wrongSeller=false}={}){
 const row={roundId:U(1),buyerId:U(2),consentId:U(3),attemptKey:U(4),sellerAccount:account,customerId:'cus_Fixture',
  paymentMethodId:'pm_Fixture',intentId:null,confirmUntil:'2026-12-09T00:00:00Z',entryExpired:false};
 const calls=[];
 let stored=null;
 const i={id:'pi_Fixture',object:'payment_intent',livemode:true,amount:1000,currency:'usd',capture_method:'manual',
   amount_received:0,payment_method_types:['card'],customer:row.customerId,payment_method:row.paymentMethodId,
   amount_capturable:0,status:state,
   metadata:{sk_auction_verification:'multi_seller_live',sk_round:row.roundId,sk_buyer:row.buyerId,
     sk_consent:row.consentId,sk_attempt:row.attemptKey},latest_charge:null};
 const charge={id:'ch_Fixture',object:'charge',livemode:true,payment_intent:i.id,amount:1000,currency:'usd',
   captured:false,amount_captured:0,payment_method_details:{type:'card'},payment_method:row.paymentMethodId,status:'succeeded'};
 const check=a=>assert.equal(a.stripeAccount,account);
 const stripe={accounts:{async retrieve(){return {id:wrongSeller?'acct_WrongFixture':'acct_1UhWcfL3kS8Xmdg8'};}},paymentIntents:{
   async create(p,a){check(a);assert.equal(p.confirm,false);assert.deepEqual(p.allowed_payment_method_types,['card']);assert.match(a.idempotencyKey,/-create$/);calls.push('create');return {...i};},
   async retrieve(pi,p,a){check(a);assert.equal(pi,i.id);assert.deepEqual(p.expand,['latest_charge']);return {...i};},
   async confirm(pi,p,a){check(a);assert.equal(pi,stored);assert.equal(p.off_session,true);assert.match(a.idempotencyKey,/-confirm$/);
     i.status='requires_capture';i.amount_capturable=1000;i.latest_charge=charge;calls.push('confirm');
     if(afterConfirmFail)throw Error('network timeout after provider commit');
     return {...i};
   },
   async cancel(pi,p,a){check(a);assert.equal(pi,stored);assert.match(a.idempotencyKey,/-release$/);
     i.status='canceled';i.amount_capturable=0;calls.push('cancel');return {...i};
   },
   async capture(){throw Error('Entry hold must never capture');},
 }};
 const rpc=async(n,p)=>{
   const name=n.replace('soldkicks_auction_multi_live_','');calls.push(name);
   if(name==='reserve_entry_hold')return {...row,intentId:stored};
   if(name==='bind_entry_hold'){if(binding){stored=p.p_intent;return true;}return false;}
   if(name==='list_entry_hold_cleanup')return stored?[{...row,intentId:stored,entryExpired:true}]:[];
   if(name==='finish_entry_hold_cleanup'){
     assert.equal(p.p_intent,stored);assert.equal(i.status,'canceled');assert.equal(i.amount_received,0);return true;
   }
   if(name==='record_entry'){
     assert.equal(p.p_account,account);assert.equal(p.p_intent,stored);assert.equal(p.p_status,'canceled');
     assert.equal(p.p_captured,0);assert.equal(p.p_authorized,1000);return true;
   }
   throw Error('Bad RPC');
 };
 return {calls,stripe,rpc,hold:()=>releaseMultiSellerEntryBeforeBid({stripe,rpc,roundId:row.roundId,buyerId:row.buyerId,sellerAccount:account,now}),
  seedOrphan(){stored=i.id;i.status='requires_capture';i.amount_capturable=1000;i.latest_charge=charge;}};
}
test('live hold is durably bound before confirmation, released after ambiguous confirmation, and never repeated on retry',async()=>{
 const x=fixture({afterConfirmFail:true});
 assert.equal(await x.hold(),true);assert.equal(await x.hold(),true);
 assert.deepEqual(x.calls,[
   'reserve_entry_hold','create','bind_entry_hold','bind_entry_hold','confirm','cancel','finish_entry_hold_cleanup','record_entry',
   'reserve_entry_hold','finish_entry_hold_cleanup','record_entry',
 ]);
});
test('unbound intent is never confirmed and never accepted',async()=>{
 const x=fixture({binding:false});
 assert.equal(await x.hold(),false);
 assert.deepEqual(x.calls,['reserve_entry_hold','create','bind_entry_hold']);
});
test('cleanup releases old bound intents with no due-claim writes, even after intake stops',async()=>{
 const x=fixture();x.seedOrphan();
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(x),{state:'complete'});
 assert.deepEqual(x.calls,['list_entry_hold_cleanup','cancel','finish_entry_hold_cleanup']);
 const wrong=fixture({wrongSeller:true});wrong.seedOrphan();
 assert.deepEqual(await processMultiSellerEntryHoldCleanup(wrong),{state:'review'});
 assert.deepEqual(wrong.calls,['list_entry_hold_cleanup']);
});
