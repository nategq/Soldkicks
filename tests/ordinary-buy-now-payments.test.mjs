import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {assertOrdinaryPaidSession,expressEnrollmentParams,ordinarySellerReady,ordinaryCheckoutParams,
  signedOrdinaryPickup,assertOrdinaryDirectIntent} from '../src/lib/ordinary-buy-now-payments.ts';

const order={id:'10000000-0000-4000-8000-000000000001',sellerId:'20000000-0000-4000-8000-000000000002',
  destination:'acct_seller',totalCents:8950,merchandiseCents:8950,livemode:false};
const now=Date.UTC(2026,11,12,15);
const shipment={token:'skord_'+'3'.repeat(32),trackingNumber:'TESTTRACKING',carrierCode:100001,
  paidAt:now-70_000,registeredAt:now-60_000};
const key='fixture-not-a-real-provider-key';
const pickupAt=new Date(now-30_000).toISOString();
function scan(patch={},status='InTransit_PickedUp',when=pickupAt){
  const raw=Buffer.from(JSON.stringify({event:'TRACKING_UPDATED',data:{
    number:shipment.trackingNumber,carrier:shipment.carrierCode,tag:shipment.token,...patch,
    track_info:{latest_status:{status:'InTransit',sub_status:status},
      latest_event:{stage:'InTransit',sub_status:status,time_utc:when}},
  }}));
  return {raw,sign:createHash('sha256').update(raw).update('/').update(key).digest('hex')};
}
const shipTo={name:'Test buyer',address:{line1:'123 Fixture Way',city:'Detroit',state:'MI',postal_code:'48201',country:'US'}};
const params=ordinaryCheckoutParams(order,'Test sneaker','https://preview.example.test',shipTo);
const meta=params.payment_intent_data.metadata;
const enrollment=expressEnrollmentParams(order.sellerId,'seller@example.test');
const account={object:'v2.core.account',id:order.destination,livemode:false,dashboard:'express',
  applied_configurations:['merchant'],identity:{country:'us'},defaults:enrollment.defaults,
  configuration:{merchant:{capabilities:{card_payments:{status:'active'},stripe_balance:{payouts:{status:'active'}}}}},
  requirements:{entries:[]},metadata:enrollment.metadata};
const session={id:'cs_test_order',status:'complete',payment_status:'paid',livemode:false,mode:'payment',
  currency:'usd',amount_total:8950,client_reference_id:order.id,payment_intent:'pi_order',metadata:meta};
const event={type:'checkout.session.completed',livemode:false,account:order.destination,data:{object:{id:session.id}}};
const intent={id:'pi_order',livemode:false,status:'succeeded',currency:'usd',
  amount:8950,amount_received:8950,application_fee_amount:627,latest_charge:'ch_order',metadata:meta};
const valid=scan();
const pickup=signedOrdinaryPickup(valid.raw,valid.sign,key,shipment,now);

test('Accounts v2 requests direct card payments without assigning losses or fees to SoldKicks',()=>{
  assert.equal(enrollment.dashboard,'express');
  assert.deepEqual(enrollment.defaults.responsibilities,{fees_collector:'stripe',losses_collector:'stripe'});
  assert.deepEqual(enrollment.configuration,{merchant:{capabilities:{card_payments:{requested:true}}}});
  assert.equal(ordinarySellerReady(account,order.sellerId,false),true);
  for(const patch of [{livemode:true},{metadata:{}},{identity:{country:'ca'}},{configuration:{}},{closed:true},
    {requirements:{entries:[{minimum_deadline:{status:'currently_due'}}]}},
    {defaults:{responsibilities:{fees_collector:'stripe',losses_collector:'application'}}}]) {
    assert.equal(ordinarySellerReady({...account,...patch},order.sellerId,false),false);
  }
});

test('Direct Checkout charges the 7% rounded application fee and has no transfer',()=>{
  assert.deepEqual(params.allowed_payment_method_types,['card']);
  assert.equal(params.customer,undefined);
  assert.equal(params.shipping_address_collection,undefined);
  assert.deepEqual(params.payment_intent_data.shipping,shipTo);
  assert.equal(params.payment_intent_data.transfer_data,undefined);
  assert.equal(params.payment_intent_data.application_fee_amount,627);
  assert.equal(params.line_items[0].price_data.unit_amount,8950);
  assert.throws(()=>ordinaryCheckoutParams({...order,totalCents:9000},'Sneaker','https://example.test'));
});

test('only the bound seller account, order, and amount may settle',()=>{
  assert.equal(assertOrdinaryPaidSession(order,session.id,event,session),'pi_order');
  for(const extra of [{livemode:true},{payment_status:'unpaid'},{currency:'cad'},{amount_total:8951},{id:'cs_test_other'}]){
    assert.throws(()=>assertOrdinaryPaidSession(order,session.id,event,{...session,...extra}));
  }
  for(const eventAccount of ['acct_other',undefined]){
    assert.throws(()=>assertOrdinaryPaidSession(order,session.id,{...event,account:eventAccount},session));
  }
});

test('verified pickup is required; rejects wrong order, tracking, carrier, old and label-only events',()=>{
  assert.ok(pickup);
  for(const s of [scan({tag:'skord_'+'4'.repeat(32)}),scan({carrier:3}),scan({number:'ANOTHERPAIR'}),
    scan({},'InfoReceived'),scan({},'InTransit_Other'),scan({},'InTransit_PickedUp',new Date(now-120_000).toISOString())]){
    assert.equal(signedOrdinaryPickup(s.raw,s.sign,key,shipment,now),null);
  }
  assert.equal(signedOrdinaryPickup(valid.raw,valid.sign,'wrong key',shipment,now),null);
  assert.equal(signedOrdinaryPickup(valid.raw,'0'.repeat(64),key,shipment,now),null);
});

test('settlement requires the exact direct fee and rejects indirect or misbound payments',()=>{
  assert.equal(assertOrdinaryDirectIntent(order,intent,intent.id),'ch_order');
  for(const patch of [{application_fee_amount:0},{status:'processing'},{livemode:true},{amount_received:8900},
    {transfer_data:{destination:order.destination}},{on_behalf_of:order.destination},{metadata:{...meta,soldkicks_destination:'acct_other'}}]){
    assert.throws(()=>assertOrdinaryDirectIntent(order,{...intent,...patch},intent.id));
  }
});

test('a delayed signed carrier pickup remains evidence, but old registrations and future scans do not',()=>{
  const sixDays=6*86400_000;
  const actualPickup=now-sixDays;
  const registered={...shipment,paidAt:actualPickup-120_000,registeredAt:actualPickup-60_000};
  const delayed=scan({},'InTransit_PickedUp',new Date(actualPickup).toISOString());
  const evidence=signedOrdinaryPickup(delayed.raw,delayed.sign,key,registered,now);
  assert.equal(evidence?.occurredAt,actualPickup);
  assert.equal(evidence?.token,registered.token);
  assert.equal(signedOrdinaryPickup(delayed.raw,delayed.sign,key,registered,now+2*86400_000),null);
  assert.equal(signedOrdinaryPickup(delayed.raw,delayed.sign,key,{...registered,registeredAt:actualPickup+1},now),null);
  const future=scan({},'InTransit_PickedUp',new Date(now+1).toISOString());
  assert.equal(signedOrdinaryPickup(future.raw,future.sign,key,shipment,now),null);
});

test('an out-of-order provider snapshot cannot make its historical scan authoritative',()=>{
  const body=JSON.parse(valid.raw);
  body.data.track_info.latest_status={status:'Delivered',sub_status:'Delivered_Other'};
  body.data.track_info.tracking={providers:[{events:[body.data.track_info.latest_event]}]};
  body.data.track_info.latest_event={stage:'Delivered',sub_status:'Delivered_Other',time_utc:new Date(now-1).toISOString()};
  const snapshot=Buffer.from(JSON.stringify(body));
  const sign=createHash('sha256').update(snapshot).update('/').update(key).digest('hex');
  assert.equal(signedOrdinaryPickup(snapshot,sign,key,shipment,now),null);
  assert.equal(signedOrdinaryPickup(valid.raw,valid.sign,key,shipment,now)?.occurredAt,Date.parse(pickupAt));
});
