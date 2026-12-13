import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {ordinarySignedDeliveryEvidence} from '../src/lib/ordinary-buy-now-delivery-evidence.ts';

const key='only_a_local_fixture';
const stamp='2026-12-12T18:00:00Z';
const now=Date.parse('2026-12-12T19:00:00Z');
const shipment={tag:'skord_'+'a'.repeat(32),trackingNumber:'TestTracking',carrierCode:3011,
  registeredAt:Date.parse('2026-12-11T17:00:00Z'),pickupAt:Date.parse('2026-12-11T18:00:00Z')};
const event={stage:'Delivered',sub_status:'Delivered_Other',time_utc:stamp};
const fixture=()=>({event:'TRACKING_UPDATED',data:{tag:shipment.tag,number:shipment.trackingNumber,carrier:shipment.carrierCode,
  track_info:{latest_status:{status:'Delivered',sub_status:'Delivered_Other'},latest_event:{...event},
    tracking:{providers:[{provider:{key:shipment.carrierCode},events:[{...event}]}]}}}});
function proof(msg=fixture(),pin=shipment,signingKey=key,at=now){
  const body=Buffer.from(JSON.stringify(msg));const signature=createHash('sha256').update(body).update('/').update(signingKey).digest('hex');
  return ordinarySignedDeliveryEvidence(body,signature,key,pin,at);
}

test('terminal carrier evidence binds verified pickup, latest delivery and the same carrier history',()=>{
  const delivered=proof();
  assert.equal(delivered?.deliveredAt,Date.parse(stamp));
  assert.match(delivered.reference,/^[a-f0-9]{64}$/);
  assert.equal(proof().reference,delivered.reference);
  for(const change of [
    m=>{m.data.tag='skord_'+'b'.repeat(32);},
    m=>{m.data.number='AnotherTracking';},
    m=>{m.data.carrier=101;},
    m=>{m.data.track_info.latest_status.status='OutForDelivery';},
    m=>{m.data.track_info.latest_event.time_utc='2026-12-12T18:01:00Z';},
    m=>{m.data.track_info.tracking.providers[0].provider.key=101;},
    m=>{m.data.track_info.tracking.providers.push(m.data.track_info.tracking.providers[0]);},
    m=>{m.data.track_info.tracking.providers[0].events[0].sub_status='DeliveryFailure_Rejected';},
  ]){
    const msg=fixture();change(msg);assert.equal(proof(msg),null);
  }
  assert.equal(proof(fixture(),{...shipment,pickupAt:null}),null);
  assert.equal(proof(fixture(),{...shipment,pickupAt:Date.parse(stamp)}),null);
  assert.equal(proof(fixture(),shipment,'wrong'),null);
  assert.equal(proof(fixture(),shipment,key,Date.parse('2026-12-20T18:00:00Z')),null);
});
