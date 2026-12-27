import assert from 'node:assert/strict';
import {test} from 'node:test';
import {independentSellerOnboardingEnabled} from '../src/lib/seller-country.ts';
import {sellerEarningsBreakdown,sellerPayoutStatus} from '../src/lib/seller-fees.ts';

test('public enrollment is closed by default in production',()=>{
  assert.equal(independentSellerOnboardingEnabled({VERCEL_ENV:'production',STRIPE_MODE:'live'}),false);
  assert.equal(independentSellerOnboardingEnabled({VERCEL_ENV:'production',STRIPE_MODE:'test'}),false);
  assert.equal(independentSellerOnboardingEnabled({}),false);
});

test('production enrollment opens only on the explicit owner gate with live Stripe',()=>{
  const open={VERCEL_ENV:'production',STRIPE_MODE:'live',SOLDKICKS_PUBLIC_SELLER_ENROLLMENT:'enabled'};
  assert.equal(independentSellerOnboardingEnabled(open),true);
  for(const change of [
    {SOLDKICKS_PUBLIC_SELLER_ENROLLMENT:'true'},
    {SOLDKICKS_PUBLIC_SELLER_ENROLLMENT:'1'},
    {SOLDKICKS_PUBLIC_SELLER_ENROLLMENT:undefined},
    {STRIPE_MODE:'test'},
    {STRIPE_MODE:undefined},
  ])assert.equal(independentSellerOnboardingEnabled({...open,...change}),false);
});

test('test and preview onboarding behavior is unchanged',()=>{
  assert.equal(independentSellerOnboardingEnabled({VERCEL_ENV:'preview',STRIPE_MODE:'test'}),true);
  assert.equal(independentSellerOnboardingEnabled({NODE_ENV:'development',STRIPE_MODE:'test'}),true);
  assert.equal(independentSellerOnboardingEnabled({VERCEL_ENV:'preview',STRIPE_MODE:'live'}),false);
});

test('earnings breakdown shows sale, 7% commission, processing estimate and net proceeds',()=>{
  assert.deepEqual(sellerEarningsBreakdown({grossCents:10000}),{
    saleCents:10000,commissionCents:700,commissionRecorded:false,commissionBps:700,
    estimatedProcessingCents:320,recordedRefundCents:null,estimatedNetProceedsCents:8980});
  const recorded=sellerEarningsBreakdown({grossCents:2200,recordedFeeCents:154,recordedRefundCents:0});
  assert.equal(recorded.commissionRecorded,true);
  assert.equal(recorded.estimatedNetProceedsCents,2200-154-recorded.estimatedProcessingCents);
  assert.throws(()=>sellerEarningsBreakdown({grossCents:1000,recordedFeeCents:1001}),/commission/);
  assert.throws(()=>sellerEarningsBreakdown({grossCents:1000,recordedRefundCents:-1}),/refund/);
});

test('payout status never represents pending payment as successful or paid as payout-available',()=>{
  assert.equal(sellerPayoutStatus('pending').payment,'Payment pending');
  assert.match(sellerPayoutStatus('pending').payout,/No payout/);
  assert.equal(sellerPayoutStatus('paid').payment,'Payment successful');
  assert.match(sellerPayoutStatus('paid').payout,/Payout pending/);
  assert.match(sellerPayoutStatus('delivered').payout,/Stripe payout schedule/);
  assert.equal(sellerPayoutStatus('expired').payment,'Payment canceled');
});
