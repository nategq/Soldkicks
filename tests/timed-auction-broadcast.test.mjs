import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  timedAuctionsEnabled,stripeHostedCheckoutUrl,timedAuctionWinnerCharge,
  timedAuctionIntentMatches,sellerPaymentFeedback,canRestartTimedAuction,
} from '../src/lib/timed-auction-policy.ts';
import {
  publicSellerBroadcastEnabled,broadcastEligibility,biddingEligibility,moderationActionsFor,
} from '../src/lib/public-broadcast-policy.ts';

const attempt='11111111-1111-4111-8111-111111111111';
const listing='22222222-2222-4222-8222-222222222222';
const seller='33333333-3333-4333-8333-333333333333';

test('timed auctions closed by default in production',()=>{
  assert.equal(timedAuctionsEnabled({VERCEL_ENV:'production',STRIPE_MODE:'live'}),false);
  assert.equal(timedAuctionsEnabled({}),false);
  const open={VERCEL_ENV:'production',STRIPE_MODE:'live',
    STOREFRONT_TIMED_AUCTIONS:'enabled',STRIPE_LIVE_SECRET_KEY:'rk_live_x'};
  assert.equal(timedAuctionsEnabled(open),true);
  for(const change of [
    {STOREFRONT_TIMED_AUCTIONS:'true'},{STRIPE_MODE:'test'},
    {STRIPE_LIVE_SECRET_KEY:'sk_test_x'},{STRIPE_LIVE_SECRET_KEY:undefined},
  ])assert.equal(timedAuctionsEnabled({...open,...change}),false);
});

test('hosted checkout URL is livemode-aware',()=>{
  assert.ok(stripeHostedCheckoutUrl('https://checkout.stripe.com/c/pay/cs_live_abc',true));
  assert.equal(stripeHostedCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_abc',true),null);
  assert.ok(stripeHostedCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_abc',false));
  assert.equal(stripeHostedCheckoutUrl('https://evil.example/c/pay/cs_live_abc',true),null);
});

test('winner charge is direct with 7% fee and no platform routing',()=>{
  const charge=timedAuctionWinnerCharge({attemptId:attempt,listingId:listing,
    sellerId:seller,destination:'acct_123',amountCents:10000});
  assert.equal(charge.feeCents,700);
  assert.equal(charge.params.application_fee_amount,700);
  assert.equal(charge.stripeAccount,'acct_123');
  assert.equal('transfer_data' in charge.params,false);
  assert.equal('on_behalf_of' in charge.params,false);
  assert.throws(()=>timedAuctionWinnerCharge({attemptId:attempt,listingId:listing,
    sellerId:seller,destination:'acct_123',amountCents:49}),/Invalid/);
});

test('intent verification rejects wrong fee, livemode and platform routing',()=>{
  const base={livemode:true,amount:10000,currency:'usd',application_fee_amount:700,
    transfer_data:null,on_behalf_of:null,
    metadata:{purpose:'soldkicks_storefront_timed_bid',
      soldkicks_storefront_attempt:attempt,soldkicks_storefront_listing_id:listing}};
  const expect={attemptId:attempt,listingId:listing,amountCents:10000,livemode:true};
  assert.equal(timedAuctionIntentMatches(base,expect),true);
  assert.equal(timedAuctionIntentMatches({...base,application_fee_amount:0},expect),false);
  assert.equal(timedAuctionIntentMatches({...base,livemode:false},expect),false);
  assert.equal(timedAuctionIntentMatches({...base,transfer_data:{destination:'acct_9'}},expect),false);
});

test('seller feedback: pending never successful, 3DS and decline distinct',()=>{
  assert.equal(sellerPaymentFeedback({settlementState:'paid'}).status,'successful');
  assert.equal(sellerPaymentFeedback({settlementState:'processing'}).status,'pending');
  assert.equal(sellerPaymentFeedback({stripeStatus:'processing'}).label,'Payment pending');
  assert.equal(sellerPaymentFeedback({stripeStatus:'requires_action'}).status,'authentication_required');
  assert.equal(sellerPaymentFeedback({stripeStatus:'requires_payment_method'}).status,'declined');
  assert.equal(sellerPaymentFeedback({settlementState:'expired'}).definitiveFailure,true);
  assert.equal(sellerPaymentFeedback({stripeStatus:'canceled'}).status,'canceled');
  // A succeeded intent for the wrong amount is never "successful".
  assert.notEqual(sellerPaymentFeedback({stripeStatus:'succeeded',
    paidAmountCents:9000,expectedAmountCents:10000}).status,'successful');
});

test('one-click restart only after definitive failure with all attempts terminal',()=>{
  const failed=sellerPaymentFeedback({settlementState:'expired'});
  assert.equal(canRestartTimedAuction({feedback:failed,attemptStates:['expired'],
    hasSuccessorListing:false,listingModerated:false}),true);
  assert.equal(canRestartTimedAuction({feedback:failed,attemptStates:['expired','recovery_open'],
    hasSuccessorListing:false,listingModerated:false}),false);
  assert.equal(canRestartTimedAuction({feedback:failed,attemptStates:['paid'],
    hasSuccessorListing:false,listingModerated:false}),false);
  assert.equal(canRestartTimedAuction({feedback:failed,attemptStates:['expired'],
    hasSuccessorListing:true,listingModerated:false}),false);
  const pending=sellerPaymentFeedback({settlementState:'processing'});
  assert.equal(canRestartTimedAuction({feedback:pending,attemptStates:['expired'],
    hasSuccessorListing:false,listingModerated:false}),false);
});

const readySeller={emailConfirmed:true,sellerAgreementAccepted:true,
  stripeChargesEnabled:true,stripePayoutsEnabled:true,stripeRequirementsDue:false,
  suspended:false,banned:false};
const openEnv={VERCEL_ENV:'production',STRIPE_MODE:'live',SOLDKICKS_PUBLIC_SELLER_BROADCAST:'enabled'};

test('public broadcasting closed by default; emergency stop wins',()=>{
  assert.equal(publicSellerBroadcastEnabled({VERCEL_ENV:'production',STRIPE_MODE:'live'}),false);
  assert.equal(broadcastEligibility({VERCEL_ENV:'production',STRIPE_MODE:'live'},readySeller).eligible,false);
  assert.equal(broadcastEligibility(openEnv,readySeller).eligible,true);
  assert.equal(broadcastEligibility({...openEnv,SOLDKICKS_BROADCAST_EMERGENCY_STOP:'enabled'},
    readySeller).eligible,false);
});

test('broadcast eligibility needs verification and agreement, not audience or sales',()=>{
  for(const change of [{emailConfirmed:false},{sellerAgreementAccepted:false},
    {stripeChargesEnabled:false},{stripePayoutsEnabled:false},
    {stripeRequirementsDue:true},{suspended:true},{banned:true}]){
    assert.equal(broadcastEligibility(openEnv,{...readySeller,...change}).eligible,false,
      JSON.stringify(change));
  }
  // A brand-new verified seller with no followers and no sales is eligible:
  // those fields are not inputs to the policy at all.
  assert.equal(broadcastEligibility(openEnv,readySeller).eligible,true);
});

test('bidding eligibility: free bidding, saved payment method, failure block',()=>{
  const ok={emailConfirmed:true,hasSavedPaymentMethod:true,suspended:false,banned:false,
    unresolvedPaymentFailures:0};
  assert.equal(biddingEligibility(ok).eligible,true);
  assert.match(biddingEligibility(ok).reason,/only the winning bidder is charged/);
  assert.equal(biddingEligibility({...ok,hasSavedPaymentMethod:false}).eligible,false);
  assert.equal(biddingEligibility({...ok,unresolvedPaymentFailures:1}).eligible,false);
  assert.equal(biddingEligibility({...ok,suspended:true}).eligible,false);
});

test('moderation actions by role',()=>{
  assert.deepEqual(moderationActionsFor('viewer'),['report','block']);
  assert.ok(moderationActionsFor('host').includes('remove_from_room'));
  assert.ok(moderationActionsFor('admin').includes('emergency_stop'));
  assert.ok(!moderationActionsFor('host').includes('suspend_host'));
});
