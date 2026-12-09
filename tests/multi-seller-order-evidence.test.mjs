import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildMultiSellerOrderEvidence} from '../src/lib/soldkicks-multi-seller-order-evidence.mjs';
import {productionConnectPlatform} from '../src/lib/soldkicks-auction-worker-http.mjs';

const id=n=>'00000000-0000-4000-8000-00000000000'+n;
const fixture=(change=()=>{})=>{
 const b={orderId:id(1),roundId:id(2),claimKey:id(3),buyerId:id(4),sellerId:id(5),sellerAccount:'acct_Seller1',
  intentId:'pi_Intent1',customerId:'cus_Customer1',paymentMethodId:'pm_Method1',amountCents:1300,feeCents:91,paymentLivemode:true};
 const charge={object:'charge',id:'ch_Exact1',payment_intent:b.intentId,livemode:true,status:'succeeded',currency:'usd',paid:true,captured:true,
  disputed:false,refunded:false,amount:1300,amount_captured:1300,amount_refunded:0,receipt_url:'https://pay.stripe.com/receipts/payment/qa'};
 const intent={object:'payment_intent',id:b.intentId,livemode:true,status:'succeeded',currency:'usd',amount:1300,amount_received:1300,
  application_fee_amount:91,capture_method:'automatic',customer:b.customerId,payment_method:b.paymentMethodId,payment_method_types:['card'],
  metadata:{soldkicks_auction_round:b.roundId,soldkicks_auction_claim:b.claimKey},latest_charge:charge};
 const refunds={has_more:false,data:[]};
 const calls=[], holder={b,charge,intent,refunds,race:false,platform:productionConnectPlatform};
 change(holder);
 const verify=buildMultiSellerOrderEvidence({rpc:async(name,args)=>{
   calls.push([name,args]);return holder.race&&calls.filter(x=>x[0]===name).length>1?{...b,sellerAccount:'acct_Seller2'}:{...b};
 },readStripe:{
   accounts:{retrieve:async()=>{calls.push(['platform']);return {id:holder.platform};}},
   paymentIntents:{retrieve:async(...args)=>{calls.push(['intent',...args]);return intent;}},
   refunds:{list:async(...args)=>{calls.push(['refunds',...args]);return refunds;}},
 }});
 return {run:(actor=b.buyerId,fields={},receiptFor)=>verify({orderId:b.orderId,viewer:{id:actor,emailVerified:true,isAnonymous:false,...fields},receiptFor}),b,calls};
};
const refund=h=>{
 h.charge.amount_refunded=1300;h.charge.refunded=true;
 h.refunds.data=[{object:'refund',id:'re_Full123',charge:h.charge.id,payment_intent:h.intent.id,amount:1300,status:'succeeded',currency:'usd'}];
};
test('only verified order participants receive minimal role-specific projection and exact captured intent uses frozen seller scope',async()=>{
 const f=fixture();
 assert.deepEqual(await f.run(f.b.buyerId),{state:'captured',orderId:f.b.orderId,role:'buyer',amountCents:1300,currency:'usd'});
 assert.equal((await f.run(f.b.sellerId)).role,'seller');
 assert.deepEqual(f.calls.find(c=>c[0]==='intent').slice(1),[f.b.intentId,{expand:['latest_charge']},{stripeAccount:f.b.sellerAccount}]);
 assert.deepEqual(f.calls.find(c=>c[0]==='refunds').slice(1),[{charge:'ch_Exact1',limit:2},{stripeAccount:f.b.sellerAccount}]);
 const n=f.calls.length;assert.deepEqual(await f.run(id(6)),{state:'unavailable'});assert.equal(f.calls.length,n+1);
 assert.deepEqual(await f.run(f.b.buyerId,{emailVerified:false}),{state:'unavailable'});assert.equal(f.calls.length,n+1);
});
test('exact full refund is projected; wrong intent/charge/account, dispute, pending and partial refunds do not project',async()=>{
 assert.equal((await fixture(refund).run()).state,'refunded');
 for(const alter of [
  h=>{refund(h);h.refunds.data[0].payment_intent='pi_Wrong1';},
  h=>{refund(h);h.refunds.data[0].charge='ch_Wrong1';},
  h=>{refund(h);h.refunds.data[0].status='pending';},
  h=>{refund(h);h.refunds.data[0].amount=1000;},
  h=>{refund(h);h.refunds.has_more=true;},
  h=>{h.platform='acct_NotPlatform';},
  h=>{h.charge.disputed=true;},
  h=>{h.intent.payment_method='pm_Wrong1';},
  h=>{h.charge.captured=false;},
 ])assert.equal((await fixture(alter).run()).state,'manual_review');
 assert.equal((await fixture(h=>{h.race=true;}).run()).state,'unavailable');
});
test('SQL exposes only a service-role immutable paid-order read and does not mutate provider or database records',()=>{
 const sql=readFileSync(new URL('../supabase/release-candidates/soldkicks-multi-seller-order-evidence.sql',import.meta.url),'utf8');
 assert.match(sql,/p_actor in \(o.buyer_id,o.seller_id\)/);
 assert.match(sql,/paid_order/);
 assert.match(sql,/multi_live_disposition/);
 assert.match(sql,/multi_live_terminal_events/);
 assert.match(sql,/multi_live_order_matches/);
 assert.doesNotMatch(sql,/canonical_orders|terminal_handoffs/);
 assert.match(sql,/multi_seller_round_map/);
 assert.match(sql,/from public,anon,authenticated,service_role/);
 assert.match(sql,/to service_role/);
 assert.doesNotMatch(sql,/\b(?:insert into|delete from|update public|drop table)\b/i);
});

test('two matching orders use their own frozen seller accounts without crossing IDs or provider scope',async()=>{
 const first=fixture();
 const second=fixture(h=>{h.b.sellerAccount='acct_Seller2';h.b.sellerId=id(7);h.b.buyerId=id(8);});
 assert.deepEqual(await first.run(second.b.sellerId),{state:'unavailable'});
 assert.deepEqual(await second.run(first.b.buyerId),{state:'unavailable'});
 assert.equal((await first.run()).state,'captured');
 assert.equal((await second.run()).state,'captured');
 assert.equal(first.calls.find(c=>c[0]==='intent')[3].stripeAccount,'acct_Seller1');
 assert.equal(second.calls.find(c=>c[0]==='intent')[3].stripeAccount,'acct_Seller2');
});


test('a Stripe receipt redirect is only returned for the exact verified buyer, amount and intent',async()=>{
 const f=fixture();
 const proof={intentId:f.b.intentId,amountCents:f.b.amountCents};
 assert.deepEqual(await f.run(f.b.buyerId,{},proof),{state:'captured',location:'https://pay.stripe.com/receipts/payment/qa'});
 assert.equal((await f.run(f.b.sellerId,{},proof)).state,'manual_review');
 assert.equal((await f.run(f.b.buyerId,{},{...proof,amountCents:600})).state,'manual_review');
 assert.equal((await f.run(f.b.buyerId,{},{...proof,intentId:'pi_Other1'})).state,'manual_review');
 assert.equal((await fixture(h=>{h.charge.receipt_url='https://untrusted.example/receipts/payment/qa';}).run(f.b.buyerId,{},proof)).state,'manual_review');
});
