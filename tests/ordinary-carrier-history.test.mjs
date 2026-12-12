import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {ordinaryHistoricalPickupEvidence} from '../src/lib/ordinary-carrier-history.ts';

const now=Date.parse('2026-12-12T18:00:00Z');
const key='fixture-only';
const order={token:'skord_'+'x'.repeat(32),trackingNumber:'FIXTURE123',carrierCode:100001,
  state:'paid',holdReason:null,recordedPickupAt:null,paidAt:now-50000,registeredAt:now-40000};
const stamp=(ms)=>new Date(ms).toISOString();
const scan={stage:'InTransit',sub_status:'InTransit_PickedUp',time_utc:stamp(now-30000)};
const newer={stage:'Delivered',sub_status:'Delivered_Other',time_utc:stamp(now-5000)};
const provider=(events=[scan],code=order.carrierCode)=>({provider:{key:code},events});
const payload=(options={})=>({event:'TRACKING_UPDATED',data:{tag:order.token,number:order.trackingNumber,
  carrier:order.carrierCode,track_info:{latest_status:{status:newer.stage,sub_status:newer.sub_status},latest_event:newer,
    tracking:{providers:[provider([scan],999),provider()]},...options}}});
function verify(body=payload(),proof=order,secret=key){
  const raw=Buffer.from(JSON.stringify(body));
  const sign=createHash('sha256').update(raw).update('/').update(secret).digest('hex');
  return ordinaryHistoricalPickupEvidence(raw,sign,key,proof,now);
}

test('valid late snapshots supply evidence only from the pinned carrier',()=>{
  assert.deepEqual(verify(),{occurredAt:now-30000,source:'17track-v2.4-history'});
  assert.equal(verify(payload({tracking:{providers:[provider([scan],999),provider([])]}})),null);
  assert.deepEqual(verify(payload({tracking:{providers:[provider([scan,scan])]}})),verify());
});
test('rejects wrong signature or mismatched order binding, held orders and existing pickup',()=>{
  assert.equal(verify(payload(),order,'wrong'),null);
  for(const proof of [{...order,token:'skord_'+'q'.repeat(32)},{...order,trackingNumber:'FIXTURE999'},
    {...order,carrierCode:1},{...order,state:'void'},{...order,holdReason:'dispute-review'},
    {...order,recordedPickupAt:now-31000}])
    assert.equal(verify(payload(),proof),null);
});
test('refuses conflicts, pre-registration, stale, invalid dates, no scans, and adverse latest status',()=>{
  for(const time_utc of [stamp(now-45000),stamp(now+10),stamp(now-5000),'2026-02-30T12:00:00Z']){
    assert.equal(verify(payload({tracking:{providers:[provider([{...scan,time_utc}])]}}),order),null);
  }
  assert.equal(verify(payload({tracking:{providers:[provider([scan,{...scan,time_utc:stamp(now-25000)}])]}})),null);
  assert.equal(verify(payload({tracking:{providers:[provider(),provider()]}})),null);
  assert.equal(verify(payload({tracking:{providers:[provider([])]}})),null);
  assert.equal(verify(payload({latest_status:{status:'Exception',sub_status:'Exception_Returning'}})),null);
  assert.equal(verify(payload({latest_event:{...newer,time_utc:stamp(now+1)}})),null);
  const old={...scan,time_utc:stamp(now-8*86400_000)};
  assert.equal(verify(payload({tracking:{providers:[provider([old])]}}),
    {...order,paidAt:now-9*86400_000,registeredAt:now-9*86400_000+1}),null);
});
