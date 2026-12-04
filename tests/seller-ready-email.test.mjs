import {test} from 'node:test';
import assert from 'node:assert/strict';
import {enteredLiveSellerReady,sellerReadyEmailCanRetry} from '../src/lib/seller-ready-email-policy.ts';

const ready={charges_enabled:true,payouts_enabled:true};
test('a signed live readiness transition needs both capabilities',()=>{
  assert.equal(enteredLiveSellerReady(true,ready,{charges_enabled:false}),true);
  assert.equal(enteredLiveSellerReady(true,ready,{payouts_enabled:false}),true);
  assert.equal(enteredLiveSellerReady(true,{...ready,payouts_enabled:false},{charges_enabled:false}),false);
});
test('sandbox, account creation and unrelated account updates do not send',()=>{
  assert.equal(enteredLiveSellerReady(false,ready,{charges_enabled:false}),false);
  assert.equal(enteredLiveSellerReady(true,ready,undefined),false);
  assert.equal(enteredLiveSellerReady(true,ready,{}),false);
  assert.equal(enteredLiveSellerReady(true,ready,{charges_enabled:true,payouts_enabled:true}),false);
});
test('ambiguous deliveries only retry within the provider deduplication window',()=>{
  const now=Date.parse('2026-12-04T12:00:00Z');
  assert.equal(sellerReadyEmailCanRetry('2026-12-03T17:00:00Z',now),true);
  assert.equal(sellerReadyEmailCanRetry('2026-12-03T16:00:00Z',now),false);
  assert.equal(sellerReadyEmailCanRetry('2026-12-03T11:00:00Z',now),false);
  assert.equal(sellerReadyEmailCanRetry('2026-12-04T13:00:00Z',now),false);
  assert.equal(sellerReadyEmailCanRetry('unknown',now),false);
});
