import assert from 'node:assert/strict';
import test from 'node:test';
import {checkoutPaymentData,checkoutStripeAccount,refundPaymentData} from '../src/lib/checkout-routing.ts';

test('independent Checkout and refund are direct charges with 7% fee, no transfer',()=>{
  const purchase={id:'fixture',is_official:false,fee_cents:700,stripe_account_id:'acct_fixture'};
  assert.deepEqual(checkoutPaymentData(purchase),{application_fee_amount:700});
  assert.equal(checkoutStripeAccount(purchase),'acct_fixture');
  assert.deepEqual(refundPaymentData(false),{refund_application_fee:true});
});

test('official Checkout and refund use a platform charge with no commission or transfer',()=>{
  const purchase={id:'fixture',is_official:true,fee_cents:0,stripe_account_id:''};
  assert.deepEqual(checkoutPaymentData(purchase),{metadata:{official_order_id:'fixture'}});
  assert.deepEqual(refundPaymentData(true),{});
  assert.equal(checkoutStripeAccount(purchase),undefined);
  assert.throws(()=>checkoutPaymentData({...purchase,fee_cents:700}),/Invalid official payment route/);
  assert.throws(()=>checkoutPaymentData({...purchase,stripe_account_id:'acct_fixture'}),/Invalid official payment route/);
});
