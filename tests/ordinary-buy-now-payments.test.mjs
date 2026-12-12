import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {assertOrdinaryPaidSession,expressEnrollmentParams,ordinarySellerReady,ordinaryCheckoutParams,
  signedOrdinaryPickup,planOrdinaryTransfer} from '../src/lib/ordinary-buy-now-payments.ts';

const order={id:'10000000-0000-4000-8000-000000000001',sellerId:'20000000-0000-4000-8000-000000000002',
  destination:'acct_seller',totalCents:8950,merchandiseCents:8950,livemode:false};
const platformId='acct_platform';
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
const params=ordinaryCheckoutParams(order,'Test sneaker','https://preview.example.test');
const meta=params.payment_intent_data.metadata;
const group=params.payment_intent_data.transfer_group;
const account={id:order.destination,type:'express',country:'US',details_submitted:true,payouts_enabled:true,
  capabilities:{transfers:'active'},requirements:{currently_due:[],past_due:[],disabled_reason:null},
  metadata:expressEnrollmentParams(order.sellerId).metadata};
const session={id:'cs_test_order',status:'complete',payment_status:'paid',livemode:false,mode:'payment',
  currency:'usd',amount_total:8950,client_reference_id:order.id,payment_intent:'pi_order',metadata:meta};
const event={type:'checkout.session.completed',livemode:false,data:{object:{id:session.id}}};
const intent={id:'pi_order',livemode:false,status:'succeeded',transfer_group:group,currency:'usd',
  amount:8950,amount_received:8950,latest_charge:'ch_order',metadata:meta};
const charge={id:'ch_order',livemode:false,status:'succeeded',paid:true,captured:true,currency:'usd',amount:8950,
  amount_captured:8950,refunded:false,disputed:false,amount_refunded:0,transfer_group:group,payment_intent:'pi_order'};
const valid=scan();
const pickup=signedOrdinaryPickup(valid.raw,valid.sign,key,shipment,now);
const stripe=(c=charge,p=intent,a=account,d=[])=>({
  accounts:{retrieve:async id=>id===null?{id:platformId}:a},
  charges:{retrieve:async()=>c},paymentIntents:{retrieve:async()=>p},disputes:{list:async()=>({data:d})},
});
const plan={order,shipment,pickup,chargeId:'ch_order',intentId:'pi_order',platformId,now};

test('Express onboarding requests only transfers and checks the exact seller binding',()=>{
  const enrollment=expressEnrollmentParams(order.sellerId);
  assert.equal(enrollment.type,'express');
  assert.deepEqual(enrollment.capabilities,{transfers:{requested:true}});
  assert.equal(ordinarySellerReady(account,order.sellerId),true);
  assert.equal(ordinarySellerReady({...account,payouts_enabled:false},order.sellerId),false);
  assert.equal(ordinarySellerReady({...account,metadata:{}},order.sellerId),false);
  assert.equal(ordinarySellerReady({...account,country:'CA'},order.sellerId),false);
});

test('platform Checkout has no destination transfer or saved card and does not invent tax handling',()=>{
  assert.deepEqual(params.allowed_payment_method_types,['card']);
  assert.equal(params.customer,undefined);
  assert.equal(params.payment_intent_data.transfer_data,undefined);
  assert.equal(params.payment_intent_data.application_fee_amount,undefined);
  assert.equal(params.line_items[0].price_data.unit_amount,8950);
  assert.throws(()=>ordinaryCheckoutParams({...order,totalCents:9000},'Sneaker','https://example.test'));
});

test('only the signed platform event for the bound paid Checkout session is eligible',()=>{
  assert.equal(assertOrdinaryPaidSession(order,session.id,event,session),'pi_order');
  for(const extra of [{livemode:true},{payment_status:'unpaid'},{currency:'cad'},{amount_total:8951},{id:'cs_test_other'}]){
    assert.throws(()=>assertOrdinaryPaidSession(order,session.id,event,{...session,...extra}));
  }
  assert.throws(()=>assertOrdinaryPaidSession(order,session.id,{...event,account:order.destination},session));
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

test('accepted shipment yields a deterministic net transfer for one exact Stripe source charge',async()=>{
  const result=await planOrdinaryTransfer({...plan,stripe:stripe()});
  assert.equal(result.params.amount,8323);
  assert.equal(result.params.source_transaction,'ch_order');
  assert.equal(result.params.destination,'acct_seller');
  assert.deepEqual(await planOrdinaryTransfer({...plan,stripe:stripe()}),result);
});
test('no plan for missing pickup, reused pickup, refund, dispute, wrong seller, or destination charge',async()=>{
  for(const p of [{...plan,pickup:null},{...plan,shipment:{...shipment,trackingNumber:'OTHER'}},{...plan,platformId:'acct_other'}]){
    await assert.rejects(planOrdinaryTransfer({...p,stripe:stripe()}));
  }
  for(const s of [stripe({...charge,amount_refunded:1}),stripe({...charge,disputed:true}),
    stripe({...charge,transfer_data:{destination:'acct_seller'}}),stripe(charge,intent,{...account,payouts_enabled:false}),
    stripe(charge,intent,account,[{id:'dp_test'}])]){
    await assert.rejects(planOrdinaryTransfer({...plan,stripe:s}));
  }
});
