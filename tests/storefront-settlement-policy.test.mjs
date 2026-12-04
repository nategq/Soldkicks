import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

registerHooks({resolve(specifier,context,next){
  return next(specifier==='./stripe-environment'&&context.parentURL?.endsWith('/storefront-settlement-policy.ts')
    ?specifier+'.ts':specifier,context);
}});
const {storefrontPreviewKey,storefrontPaymentPhase,storefrontSetupMetadata,storefrontIntentMetadata}
  =await import('../src/lib/storefront-settlement-policy.ts');

test('storefront settlement cannot use live credentials regardless of flag or deploy environment',()=>{
  const valid={STOREFRONT_SETTLEMENT_PREVIEW_ENABLED:'true',STRIPE_MODE:'test',STRIPE_SECRET_KEY:'sk_test_Only'};
  assert.equal(storefrontPreviewKey(valid),'sk_test_Only');
  assert.equal(storefrontPreviewKey({...valid,VERCEL_ENV:'production',STRIPE_LIVE_SECRET_KEY:'sk_live_Other'}),'sk_test_Only');
  for(const change of [
    {STRIPE_MODE:'live'},{STRIPE_MODE:undefined},{STOREFRONT_SETTLEMENT_PREVIEW_ENABLED:'false'},
    {STRIPE_SECRET_KEY:'sk_live_Other'},{STRIPE_SECRET_KEY:'rk_live_Other'},{STRIPE_SECRET_KEY:'rk_test_Other'},
    {STRIPE_SECRET_KEY:undefined,STRIPE_LIVE_SECRET_KEY:'sk_live_Only'},
  ])assert.equal(storefrontPreviewKey({...valid,...change}),null);
});

test('only exact payment success and definitively unpaid cancellation permit terminal transitions',()=>{
  assert.equal(storefrontPaymentPhase('succeeded',5500,5500),'paid');
  assert.equal(storefrontPaymentPhase('succeeded',5499,5500),'unsafe');
  assert.equal(storefrontPaymentPhase('canceled',0,5500),'canceled');
  assert.equal(storefrontPaymentPhase('canceled',1,5500),'unsafe');
  assert.equal(storefrontPaymentPhase('processing',0,5500),'wait');
  assert.equal(storefrontPaymentPhase('requires_action',0,5500),'failed');
  assert.equal(storefrontPaymentPhase('requires_confirmation',0,5500),'confirm');
});

test('scope carries no order ID, live-room ID, transfer, or unrelated account context',()=>{
  const setup=storefrontSetupMetadata('buyer','listing');
  assert.deepEqual(setup,{
    purpose:'soldkicks_storefront_preview_bid',soldkicks_storefront_buyer_id:'buyer',
    soldkicks_storefront_listing_id:'listing',soldkicks_storefront_terms:'storefront-preview-auto-v1',terms:'storefront-preview-auto-v1',
  });
  assert.deepEqual(storefrontIntentMetadata('attempt','listing'),{
    soldkicks_storefront_attempt:'attempt',soldkicks_storefront_listing_id:'listing',
  });
});
