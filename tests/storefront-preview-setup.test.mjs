import assert from 'node:assert/strict';
import {test} from 'node:test';
import {storefrontCheckoutMetadata,storefrontSettlementEnabled,stripeHostedTestCheckoutUrl} from '../src/lib/storefront-preview-policy.ts';

test('server switch only accepts explicitly enabled Sandbox with a test secret',()=>{
  const enabled={STRIPE_MODE:'test',STOREFRONT_SETTLEMENT_PREVIEW_ENABLED:'true',STRIPE_SECRET_KEY:'sk_test_disposable'};
  assert.equal(storefrontSettlementEnabled(enabled),true);
  for(const patch of [{STRIPE_MODE:'live'},{STRIPE_MODE:undefined},{STOREFRONT_SETTLEMENT_PREVIEW_ENABLED:'false'},
    {STRIPE_SECRET_KEY:'sk_live_no'},{STRIPE_SECRET_KEY:undefined},{STRIPE_SECRET_KEY:'rk_live_no'}]){
    assert.equal(storefrontSettlementEnabled({...enabled,...patch}),false);
  }
});

test('explicit consent is bound to a specific sandbox buyer, listing and bid',()=>{
  const fields=storefrontCheckoutMetadata('buyer-a','listing-a',9250);
  assert.equal(fields.purpose,'soldkicks_storefront_preview_bid');
  assert.equal(fields.soldkicks_storefront_buyer_id,'buyer-a');
  assert.equal(fields.soldkicks_storefront_listing_id,'listing-a');
  assert.equal(fields.soldkicks_storefront_terms,'storefront-preview-auto-v1');
  assert.equal(fields.amount_cents,'9250');
  assert.notDeepEqual(fields,storefrontCheckoutMetadata('buyer-a','listing-a',9750));
});

test('hosted setup redirect rejects live Checkout, impostor hosts and insecure URLs',()=>{
  assert.equal(stripeHostedTestCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_safe#token'),
    'https://checkout.stripe.com/c/pay/cs_test_safe#token');
  for(const candidate of ['https://checkout.stripe.com.evil.example/c/pay/cs_test_x','https://evil.example/c/pay/cs_test_x',
    'https://checkout.stripe.com/c/pay/cs_live_x','https://checkout.stripe.com/other/cs_test_x',
    'http://checkout.stripe.com/c/pay/cs_test_x','https://user@checkout.stripe.com/c/pay/cs_test_x',null]){
    assert.equal(stripeHostedTestCheckoutUrl(candidate),null);
  }
});
