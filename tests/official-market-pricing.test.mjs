import assert from 'node:assert/strict';
import test from 'node:test';
import {estimateOfficialMarketPrice,officialMarketPriceCents} from '../src/lib/official-market-pricing.ts';

test('includes all delivered costs and rounds the $35 floor to a whole dollar',()=>{
  assert.deepEqual(estimateOfficialMarketPrice({
    itemAskCents:7300,sourcingFeesCents:700,shippingCents:1200,sourcingTaxCents:800,
  }),{deliveredCostCents:10000,priceCents:14000,estimatedStripeFeeCents:436,estimatedContributionCents:3564});
});
test('uses the 25% markup when that exceeds the floor',()=>{
  assert.deepEqual(estimateOfficialMarketPrice({
    itemAskCents:31800,sourcingFeesCents:2200,shippingCents:0,sourcingTaxCents:0,
  }),{deliveredCostCents:34000,priceCents:42500,estimatedStripeFeeCents:1263,estimatedContributionCents:7237});
});
test('uses the lowest whole-dollar price that meets both constraints',()=>{
  for(let cost=1;cost<100000;cost+=3){
    const p=officialMarketPriceCents(cost), low=p-100;
    assert.equal(p%100,0);
    assert.ok(p*4>=cost*5 && p*971>=(cost+3530)*1000);
    assert.ok(low*4<cost*5 || low*971<(cost+3530)*1000);
  }
});
test('rejects invalid quotes',()=>{
  for(const value of [-1,1.25,NaN,Infinity,Number.MAX_SAFE_INTEGER])assert.throws(()=>officialMarketPriceCents(value),RangeError);
  assert.throws(()=>estimateOfficialMarketPrice({itemAskCents:100,shippingCents:0,sourcingTaxCents:0}),RangeError);
});
