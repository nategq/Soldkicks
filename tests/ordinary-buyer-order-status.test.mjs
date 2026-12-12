import assert from 'node:assert/strict';
import test from 'node:test';
import {ordinaryBuyerOrderStatus,ordinaryBuyerShipmentStatus} from '../src/lib/ordinary-buyer-order-status.ts';

test('only paid or transferred buyer orders report confirmed payment',()=>{
  const labels={paid:'Payment confirmed',transferred:'Payment confirmed',reserved:'Awaiting payment confirmation',
    void:'Checkout expired',blocked:'Order blocked',unknown:'Order status unavailable'};
  for(const [state,label] of Object.entries(labels)){
    assert.equal(ordinaryBuyerOrderStatus(state,null),label);
    assert.equal(ordinaryBuyerOrderStatus(state,'dispute-review'),'Under support review');
  }
  assert.equal(ordinaryBuyerOrderStatus(undefined,null),'Order status unavailable');
});

test('buyer shipping status separates a tracking number from signed pickup',()=>{
  assert.equal(ordinaryBuyerShipmentStatus('paid',null,null,null),'Tracking not yet recorded');
  assert.equal(ordinaryBuyerShipmentStatus('paid',null,'test-label',null),'Tracking recorded · carrier pickup not yet verified');
  assert.equal(ordinaryBuyerShipmentStatus('paid',null,'test-label','2026-12-12T10:00:00Z'),'Carrier pickup verified');
  assert.equal(ordinaryBuyerShipmentStatus('paid','dispute-review','test-label','2026-12-12T10:00:00Z'),null);
  assert.equal(ordinaryBuyerShipmentStatus('blocked',null,'test-label','2026-12-12T10:00:00Z'),null);
});
