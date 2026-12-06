import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {quoteSellerFees} from '../src/lib/seller-fees.ts';

registerHooks({
  resolve(specifier,context,nextResolve){
    if(specifier==='./seller-fees'&&context.parentURL?.endsWith('/seller-payout-preview.ts')){
      return nextResolve('./seller-fees.ts',context);
    }
    return nextResolve(specifier,context);
  },
});
const {previewSellerPayout}=await import('../src/lib/seller-payout-preview.ts');

test('previews the marketplace fee and labels seller proceeds as before processing',()=>{
  assert.deepEqual(previewSellerPayout('100.00'),{
    grossCents:10000,platformFeeCents:700,feePercent:7,payoutBeforeProcessingCents:9300,
  });
  assert.equal(previewSellerPayout('49.50').platformFeeCents,quoteSellerFees(4950).platformFeeCents);
  assert.equal(previewSellerPayout('19.99').payoutBeforeProcessingCents,1859);
});

test('handles cent precision and suppresses invalid, incomplete, or unsupported amounts',()=>{
  assert.equal(previewSellerPayout('.05').grossCents,5);
  assert.equal(previewSellerPayout(' 4. ').grossCents,400);
  assert.equal(previewSellerPayout('999999.99').grossCents,99999999);
  for(const amount of ['', '.', '0.00', '-1', '1.001', '12e2', '1,200', '1000000', 'Infinity']){
    assert.equal(previewSellerPayout(amount),null,amount);
  }
});
