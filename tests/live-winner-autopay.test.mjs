import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {
  intentLiveState,liveBidConsentVersion,liveBidFreeNotice,liveWinnerChargeType,
  liveWinnerFeeCents,winnerChargeCreateParams,winnerChargeErrorState,
  winnerChargeStripeAccount,
} from '../src/lib/live-auction-payment-policy.ts';
import {orderNoticeEligible} from '../src/lib/marketplace-notification-policy.ts';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('five-state feedback: pending is never success, canceled is distinct',()=>{
  assert.equal(intentLiveState({status:'succeeded'}),'paid');
  assert.equal(intentLiveState({status:'processing'}),'processing');
  assert.equal(intentLiveState({status:'requires_confirmation'}),'processing');
  assert.equal(intentLiveState({status:'requires_payment_method'}),'processing');
  assert.equal(intentLiveState({status:'requires_action'}),'needs_action');
  assert.equal(intentLiveState({status:'requires_payment_method',last_payment_error:{code:'authentication_required'}}),'needs_action');
  assert.equal(intentLiveState({status:'requires_payment_method',last_payment_error:{decline_code:'insufficient_funds'}}),'declined');
  assert.equal(intentLiveState({status:'canceled'}),'canceled');
  // A canceled intent keeps its last error; it must still read canceled.
  assert.equal(intentLiveState({status:'canceled',last_payment_error:{code:'authentication_required'}}),'canceled');
});

test('winner-charge confirm failures map only explicit issuer outcomes',()=>{
  assert.equal(winnerChargeErrorState({code:'authentication_required'}),'needs_action');
  assert.equal(winnerChargeErrorState({decline_code:'insufficient_funds',type:'StripeCardError'}),'declined');
  assert.equal(winnerChargeErrorState({type:'StripeConnectionError'}),'processing');
  assert.equal(winnerChargeErrorState({}),'processing');
});

test('consent v3 states free bidding and winner-only charge',()=>{
  assert.equal(liveBidConsentVersion,'live-winner-charge-v3');
  assert.match(liveBidFreeNotice,/Bidding is free — no hold is placed on your card/);
  assert.match(liveBidFreeNotice,/only|If you win, SoldKicks charges your saved card the winning amount automatically/);
  assert.match(liveBidFreeNotice,/never charged/);
});

test('fee mirror is exactly 7% round-half-up',()=>{
  assert.equal(liveWinnerFeeCents(5000),350);
  assert.equal(liveWinnerFeeCents(5500),385);
  assert.equal(liveWinnerFeeCents(6000),420);
  assert.equal(liveWinnerFeeCents(7150),501);
  assert.equal(liveWinnerFeeCents(500),35);
});

test('winner charge is created unconfirmed, automatic capture, metadata from birth',()=>{
  const claim={order_id:'order-1',amount_cents:6000,fee_cents:420,
    stripe_account_id:'acct_seller',buyer_customer:'cus_buyer',
    buyer_payment_method:'pm_buyer',
    shipping:{name:'Buyer',address:{line1:'1 Main',city:'Albany',state:'NY',postal_code:'12207',country:'US'}}};
  const params=winnerChargeCreateParams(claim,'listing-1');
  assert.equal(params.amount,6000);
  assert.equal(params.capture_method,'automatic');
  assert.equal(params.application_fee_amount,420);
  assert.equal(params.customer,'cus_buyer');
  assert.equal(params.payment_method,'pm_buyer');
  assert.deepEqual(params.metadata,{soldkicks_auto_order_id:'order-1',soldkicks_live_listing:'listing-1'});
  // Provisional charge type pending owner comparison: destination today,
  // single switch in the policy module, no Stripe-Account header.
  assert.equal(liveWinnerChargeType,'destination');
  assert.deepEqual(params.transfer_data,{destination:'acct_seller'});
  assert.equal(winnerChargeStripeAccount('acct_seller'),undefined);
  const policy=read('src/lib/live-auction-payment-policy.ts');
  assert.match(policy,/PROVISIONAL charge type, pending the owner's destination-vs-direct/);
  assert.match(policy,/not a final owner-approved model/i);
  assert.match(policy,/Clone the buyer's saved payment method/);
  assert.match(policy,/Connect-scoped webhook/);
});

test('automatic payment notices are live only and require a paid order',()=>{
  const order={stripe_session_id:null,stripe_payment_intent_id:'pi_automaticfixture',payment_livemode:true,status:'awaiting_shipment'};
  assert.equal(orderNoticeEligible(order,'purchase'),true);
  assert.equal(orderNoticeEligible({...order,payment_livemode:false},'purchase'),false);
  assert.equal(orderNoticeEligible({...order,status:'pending'},'purchase'),false);
});

test('bid path is setup-only with request-UUID idempotency, no hold creation',()=>{
  const payment=read('src/lib/live-auction-payment.ts');
  assert.match(payment,/export async function placeEligibleLiveBid/);
  assert.match(payment,/place_eligible_live_bid/);
  assert.match(payment,/p_request:requestId/);
  assert.doesNotMatch(payment,/placeFundedLiveBid|prepare_live_bid_hold|place_authorized_live_bid/);
  assert.doesNotMatch(payment,/capture_method:'manual',shipping/);
  assert.doesNotMatch(payment,/paymentIntents\.capture/);
  // Flag stays default-off; only the literal 'true' enables bidding.
  assert.match(payment,/LIVE_AUCTION_AUTOPAY_ENABLED==='true'/);
  const bids=read('src/app/api/bids/route.ts');
  assert.match(bids,/requestId:z\.uuid\(\)\.optional\(\)/);
  assert.match(bids,/placeEligibleLiveBid\(buyer,listingId,roomId,roundStartedAt,amountCents,requestId\)/);
  assert.match(bids,/This auction is temporarily paused/);
  const card=read('src/components/ListingCard.tsx');
  assert.match(card,/crypto\.randomUUID\(\)/);
  assert.match(card,/requestId/);
  assert.match(card,/Placing bid…/);
  assert.match(card,/liveBidFreeNotice/);
  assert.doesNotMatch(card,/busy&&\(item\.live_auto_payment\|\|storefrontBid\)\?'Checking card/);
});

test('settlement is claim -> create -> bind -> confirm, drain runs flag-off',()=>{
  const payment=read('src/lib/live-auction-payment.ts');
  const create=payment.indexOf('paymentIntents.create');
  const bind=payment.indexOf('bind_live_winner_intent');
  const confirm=payment.indexOf('paymentIntents.confirm');
  assert.ok(create>0&&bind>create&&confirm>bind,'create, then bind, then confirm');
  assert.match(payment,/claim_live_winner_settlement/);
  assert.match(payment,/idempotencyKey:'live-winner-charge-'\+claim\.order_id/);
  assert.match(payment,/idempotencyKey:'live-winner-confirm-'\+claim\.order_id/);
  assert.match(payment,/off_session:true/);
  // Drain rule: processLiveWinner/releaseNow are not flag-gated.
  const processBody=payment.slice(payment.indexOf('export async function processLiveWinner'));
  assert.doesNotMatch(processBody,/auctionPayEnabled/);
  const releaseBody=payment.slice(payment.indexOf('export async function releaseNow'),
    payment.indexOf('export async function placeEligibleLiveBid'));
  assert.doesNotMatch(releaseBody,/auctionPayEnabled/);
  const cron=read('src/app/api/cron/live-auction-auto/route.ts');
  assert.doesNotMatch(cron,/auctionPayEnabled/);
});

test('canceled flows through webhook, recovery, and seller feedback',()=>{
  const webhook=read('src/app/api/webhooks/stripe/route.ts');
  assert.match(webhook,/payment_intent\.canceled'\)\n\s+&&event\.data\.object\.metadata\?\.soldkicks_auto_order_id/);
  const recovery=read('src/app/api/live-payment-recovery/route.ts');
  assert.match(recovery,/\['declined','needs_action','canceled'\]/);
  assert.match(recovery,/capture_method==='automatic'/);
  assert.match(recovery,/amount_received>0/);
  const panel=read('src/components/LiveAuctionPayment.tsx');
  assert.match(panel,/Payment canceled · Not sold/);
  assert.match(panel,/Payment processing · Do not ship yet/);
  assert.match(panel,/Buyer approval required · Not sold/);
  assert.match(panel,/state==='declined'\|\|state==='needs_action'\|\|state==='canceled'/);
});
