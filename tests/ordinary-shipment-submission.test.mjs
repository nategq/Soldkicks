import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {ordinaryTrackingSubmission,sellerTrackingEnabled} from '../src/lib/ordinary-shipment-submission.ts';

const tracking={orderId:'10821e4b-fcaa-47b0-b159-6d07fbfcce57',carrier:'UPS',trackingNumber:' 1z487abc '};
test('accepts normalized tracking data but no seller, payment, pickup or verification override',()=>{
  assert.equal(ordinaryTrackingSubmission.parse(tracking).trackingNumber,'1Z487ABC');
  for(const patch of [{carrier:'unsupported'},{trackingNumber:'https://example.com'},
    {trackingNumber:'1Z'+ '9'.repeat(90)},{pickup_at:'2026-12-12'},{seller_id:tracking.orderId},
    {paid_at:'2026-12-12'},{registered_at:'2026-12-12'}]){
    assert.equal(ordinaryTrackingSubmission.safeParse({...tracking,...patch}).success,false);
  }
});
test('requires explicit seller tracking gate',()=>{
  assert.equal(sellerTrackingEnabled({}),false);
  assert.equal(sellerTrackingEnabled({ORDINARY_BUY_NOW_SELLER_TRACKING:'0'}),false);
  assert.equal(sellerTrackingEnabled({ORDINARY_BUY_NOW_SELLER_TRACKING:'1'}),true);
});
test('seller route only records an unverified submission against a paid own order',()=>{
  const route=readFileSync(new URL('../src/app/api/ordinary-buy-now/submit-tracking/route.ts',import.meta.url),'utf8');
  for(const boundary of [".eq('seller_id',seller.id)",".eq('livemode',config.livemode)",".eq('state','paid')",
    ".is('hold_reason',null)",".is('registered_at',null)",".is('seller_tracking_submitted_at',null)"]){
    assert.ok(route.includes(boundary),boundary);
  }
  assert.doesNotMatch(route,/\b(?:pickup_at|registered_at|tracking_tag)\s*:/);
  assert.doesNotMatch(route,/\b(?:fetch|Stripe)\s*\(/);
});
