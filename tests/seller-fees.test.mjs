import assert from 'node:assert/strict';
import { test } from 'node:test';
import { quoteSellerFees } from '../src/lib/seller-fees.ts';

test('platform and estimated processing use separate half-up cents and do not compound', () => {
  assert.deepEqual(quoteSellerFees(10000),{platformFeeCents:700,estimatedProcessingCents:320});
  assert.deepEqual(quoteSellerFees(5500),{platformFeeCents:385,estimatedProcessingCents:190});
  assert.deepEqual(quoteSellerFees(1500),{platformFeeCents:105,estimatedProcessingCents:74});
  assert.deepEqual(quoteSellerFees(10000,true),{platformFeeCents:0,estimatedProcessingCents:320});
  assert.deepEqual(quoteSellerFees(0),{platformFeeCents:0,estimatedProcessingCents:0});
  assert.throws(() => quoteSellerFees(-1),/gross/);
});
