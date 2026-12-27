import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

// Owner decision 2026-12-26 21:12 EST: Direct Charges preferred, 7% fee.
// No destination-charge construction may remain in independent-seller lanes.
test('no destination-charge construction in converted lanes',()=>{
  for(const path of [
    'src/lib/checkout-routing.ts',
    'src/lib/live-auction-payment-policy.ts',
    'src/lib/live-auction-payment.ts',
    'src/app/api/checkout/route.ts',
  ]){
    const source=read(path);
    assert.doesNotMatch(source,/transfer_data:\{destination/,path);
    assert.doesNotMatch(source,/reverse_transfer:true,refund_application_fee:true\}/,path);
  }
});

test('legacy checkout creates the session on the seller account',()=>{
  const route=read('src/app/api/checkout/route.ts');
  assert.match(route,/checkoutStripeAccount\(purchase\)/);
  assert.match(route,/sessions\.retrieve\(purchase\.stripe_session_id,\{\},sessionOptions\)/);
  assert.match(route,/\{\.\.\.sessionOptions,idempotencyKey:'order-'\+purchase\.id\}/);
  // Production/live independent legacy checkout stays preview-gated.
  const policy=read('src/lib/official-checkout-policy.ts');
  assert.match(policy,/VERCEL_ENV==='production'\|\|env\.STRIPE_MODE==='live'/);
});

test('autopay settlement clones the card and confirms the clone',()=>{
  const payment=read('src/lib/live-auction-payment.ts');
  assert.match(payment,/paymentMethods\.create\(/);
  assert.match(payment,/idempotencyKey:'live-winner-pm-clone-'\+claim\.order_id/);
  assert.match(payment,/winnerChargeCreateParams\(claim,listingId,clonedPaymentMethod\)/);
  assert.match(payment,/payment_method:stripeId\(intent\.payment_method\)/);
  assert.match(payment,/LIVE_AUCTION_AUTOPAY_ENABLED==='true'/);
});

test('Connect webhook events accepted only for SoldKicks order types',()=>{
  const webhook=read('src/app/api/webhooks/stripe/route.ts');
  assert.match(webhook,/connectOrderEvent/);
  assert.match(webhook,/charge\.dispute\.created/);
  assert.match(webhook,/event\.account\?\{stripeAccount:event\.account\}/);
  assert.match(webhook,/Incorrect Connect event/);
});

test('refund review uses seller context with legacy fallback',()=>{
  const review=read('src/app/refund-review/review.ts');
  assert.match(review,/stripe_account_id/);
  assert.match(review,/retrieveWithFallback/);
  assert.match(review,/legacyDestination/);
  assert.match(review,/refundPaymentData\(order\.data\.is_official\)/);
});

test('seller eligibility and fee config documented in code',()=>{
  const payments=read('src/lib/ordinary-buy-now-payments.ts');
  assert.match(payments,/fees_collector:'stripe',losses_collector:'stripe'/);
  assert.match(payments,/ordinarySellerReady/);
  assert.match(payments,/card_payments\?\.status==='active'/);
  assert.match(payments,/stripe_balance\?\.payouts\?\.status==='active'/);
});
