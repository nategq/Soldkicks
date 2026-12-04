import assert from 'node:assert/strict';
import test from 'node:test';
import {makeSupplierTrackingToken,verifySupplierTrackingToken,supplierTrackingWindow} from '../src/lib/supplier-fulfillment-token.ts';
import {supplierOrderCsv} from '../src/lib/supplier-fulfillment-csv.ts';
import {productionOrderNotifications,shipmentNoticeText} from '../src/lib/supplier-fulfillment-notice.ts';
import {orderNoticeEligible} from '../src/lib/marketplace-notification-policy.ts';

test('tracking proof cannot change the order, seller, scope or expiry',()=>{
  const now=1_800_000_000;
  const key='a private test fixture key, never create production credentials in tests';
  const claim={orderId:'10000000-0000-4000-8000-000000000001',actorId:'10000000-0000-4000-8000-000000000002',scope:'seller'};
  const token=makeSupplierTrackingToken(key,claim,now);
  assert.deepEqual(verifySupplierTrackingToken(key,token,now),{...claim,expires:now+supplierTrackingWindow});
  assert.equal(verifySupplierTrackingToken(key,token.replace('seller','official'),now),null);
  assert.equal(verifySupplierTrackingToken(key,token.replace(claim.actorId,claim.orderId),now),null);
  assert.equal(verifySupplierTrackingToken(key,token,now+supplierTrackingWindow),null);
  assert.equal(verifySupplierTrackingToken('other-key',token,now),null);
  assert.equal(verifySupplierTrackingToken(key,'a'.repeat(10_000),now),null);
});

test('private export limits fields, escapes CSV, and neutralizes spreadsheet formulas',()=>{
  const csv=supplierOrderCsv({id:'fixture',supplier_name:'Supplier "One"',supplier_sku:'  =bad()',shipping_name:'Jane Example',
    shipping:{address:{line1:'123 Fixture Lane',city:'Example',postal_code:'00123',country:'US'},email:'omit@example.com',phone:'0000'}},
    {url:'https://soldkicks.com/api/supplier-fulfillment/tracking',token:'token-goes-in-header'});
  assert.match(csv,/tracking_callback_url,tracking_bearer_token/);
  assert.match(csv,/"Supplier ""One""","'  =bad\(\)"/);
  assert.ok(csv.includes('"00123"'));
  assert.doesNotMatch(csv,/omit@example.com|0000|\?token=/);
});

test('mixed-mode Official shipping notifications need a persisted live charge, not global live mode',()=>{
  const env={VERCEL_ENV:'production',STRIPE_MODE:'test'};
  const order={payment_livemode:true,stripe_session_id:'cs_live_order',status:'shipped'};
  assert.equal(productionOrderNotifications(env),true);
  assert.equal(orderNoticeEligible(order,'shipping'),true);
  assert.equal(orderNoticeEligible({...order,payment_livemode:false,stripe_session_id:'cs_test_order'},'shipping'),false);
  assert.equal(productionOrderNotifications({...env,VERCEL_ENV:'preview'}),false);
  assert.match(shipmentNoticeText('UPS','1Z1234567890123456'),/Carrier: UPS. Tracking number: 1Z1234567890123456/);
  assert.doesNotMatch(shipmentNoticeText('UPS','<html>'),/<html>/);
});
