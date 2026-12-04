import assert from 'node:assert/strict';
import test from 'node:test';
import {bidAuthorizationError,intentLiveState,winningCaptureParams} from '../src/lib/live-auction-payment-policy.ts';
import {orderNoticeEligible} from '../src/lib/marketplace-notification-policy.ts';

test('requires a confirmed successful Stripe intent before marking the auction paid',()=>{
  assert.equal(intentLiveState({status:'succeeded'}),'paid');
  assert.equal(intentLiveState({status:'processing'}),'processing');
  assert.equal(intentLiveState({status:'requires_capture'}),'processing');
  assert.equal(intentLiveState({status:'requires_confirmation'}),'processing');
  assert.equal(intentLiveState({status:'requires_payment_method'}),'processing');
});
test('distinguishes an issuer approval from a decline',()=>{
  assert.equal(intentLiveState({status:'requires_action'}),'needs_action');
  assert.equal(intentLiveState({status:'requires_payment_method',last_payment_error:{code:'authentication_required'}}),'needs_action');
  assert.equal(intentLiveState({status:'requires_payment_method',last_payment_error:{decline_code:'insufficient_funds'}}),'declined');
  assert.equal(intentLiveState({status:'canceled'}),'declined');
});
test('automatic payment notices are live only and require a paid order',()=>{
  const order={stripe_session_id:null,stripe_payment_intent_id:'pi_automaticfixture',payment_livemode:true,status:'awaiting_shipment'};
  assert.equal(orderNoticeEligible(order,'purchase'),true);
  assert.equal(orderNoticeEligible({...order,payment_livemode:false},'purchase'),false);
  assert.equal(orderNoticeEligible({...order,status:'pending'},'purchase'),false);
});

test('reports insufficient funds only when returned by the issuer',()=>{
  assert.match(bidAuthorizationError({decline_code:'insufficient_funds'}),/^Insufficient funds/);
  assert.match(bidAuthorizationError({code:'requires_action'}),/requires verification/);
  assert.doesNotMatch(bidAuthorizationError({decline_code:'generic_decline'}),/insufficient funds/i);
});

test('uses Stripe single capture without a multicapture-only parameter',()=>{
  assert.deepEqual(winningCaptureParams('winner-order',1500),{
    amount_to_capture:1500,metadata:{soldkicks_auto_order_id:'winner-order'},
  });
});
