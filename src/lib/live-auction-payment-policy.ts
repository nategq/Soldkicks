// Ordinary live autopay is setup-only free bidding (Phase 11): saving a card
// and shipping details makes a buyer eligible to bid, but no authorization
// hold is placed for any bid. Only the winning bidder is charged, once, at
// settlement. Consent v3 states exactly that; earlier consent versions do
// not authorize this flow and buyers re-run setup once.
export const liveBidConsentVersion='live-winner-charge-v3';
export const liveBidSetupRequired='Save your card and shipping details before bidding live';
export const liveBidFreeNotice='Bidding is free — no hold is placed on your card. If you win, SoldKicks charges your saved card the winning amount automatically. If you don’t win, you are never charged.';

// Seller/buyer payment feedback. 'processing' is pending and must never be
// shown as success; 'canceled' is distinct from 'declined'.
export type LivePaymentState='processing'|'paid'|'declined'|'needs_action'|'canceled'|'restarted';
export function intentLiveState(intent:{status:string;last_payment_error?:{code?:string|null;decline_code?:string|null}|null}):LivePaymentState {
  if(intent.status==='succeeded')return 'paid';
  if(intent.status==='canceled')return 'canceled';
  if(intent.status==='requires_action'||intent.last_payment_error?.code==='authentication_required'||
    intent.last_payment_error?.decline_code==='authentication_required')return 'needs_action';
  if(intent.status==='requires_payment_method'&&intent.last_payment_error)return 'declined';
  return 'processing';
}

// Map a winner-charge confirm failure to a feedback state. Only an explicit
// issuer outcome is definitive; anything uncertain stays 'processing' so the
// worker/webhook reconcile the same intent instead of relisting or recharging.
export function winnerChargeErrorState(error:{code?:string|null;decline_code?:string|null;type?:string|null}):LivePaymentState {
  if(error.code==='authentication_required'||error.decline_code==='authentication_required'||
    error.code==='requires_action')return 'needs_action';
  if(error.type==='StripeCardError'||error.decline_code)return 'declined';
  return 'processing';
}

// Mirror of public.marketplace_independent_platform_fee: 7% (700bps),
// round-half-up, pinned on the order at settlement.
export function liveWinnerFeeCents(amountCents:number){
  return Math.floor((amountCents*700+5000)/10000);
}

// Direct Charges (owner decision 2026-12-26, 21:12 EST): the winner
// PaymentIntent is created on the seller's connected account
// (Stripe-Account header) with application_fee_amount = 7% (700bps).
// No transfer_data/destination charge: refunds, disputes and negative
// balances debit the seller's balance, not the sole-proprietor platform.
// The buyer's saved card lives on the platform, so settlement clones the
// payment method onto the seller account first (see processLiveWinner);
// Connect-scoped webhook events for these intents are accepted and
// retrieved under the seller's Stripe-Account header. Gates stay closed:
// LIVE_AUCTION_AUTOPAY_ENABLED default off + DB controls default false +
// release-candidate SQL not applied. Fee-payer/liability: seller accounts
// are created with fees_collector=stripe / losses_collector=stripe
// (ordinary lane config); verify in test mode before activation.
export const liveWinnerChargeType='direct' as const;

export type WinnerChargeClaim={
  order_id:string;amount_cents:number;fee_cents:number;stripe_account_id:string;
  buyer_customer:string;buyer_payment_method:string;
  shipping:{name:string;address:{line1:string;line2?:string;city:string;state:string;postal_code:string;country:string}};
};

// Stripe-Account header value for winner-intent calls (direct charge).
export function winnerChargeStripeAccount(sellerStripeAccountId:string):string|undefined{
  return sellerStripeAccountId;
}

// Single decision point for how the winner PaymentIntent is created:
// unconfirmed, automatic capture, metadata from birth, 7% fee either way.
export function winnerChargeCreateParams(claim:WinnerChargeClaim,listingId:string,clonedPaymentMethod?:string){
  return {
    amount:claim.amount_cents,currency:'usd' as const,
    // Direct charge: no platform customer on the seller account; the
    // cloned payment method (created under the seller's Stripe-Account
    // header) is confirmed off-session at settlement.
    payment_method:clonedPaymentMethod??claim.buyer_payment_method,
    allowed_payment_method_types:['card'],
    capture_method:'automatic' as const,shipping:claim.shipping,
    application_fee_amount:claim.fee_cents,
    metadata:{soldkicks_auto_order_id:claim.order_id,soldkicks_live_listing:listingId},
  };
}
