// Approved marketplace commission: 700bps (7%), matching seller-fees.ts
// SOLDKICKS_MARKETPLACE_FEE_BPS and the ordinary Buy Now fee rounding.
export const SOLDKICKS_MARKETPLACE_FEE_BPS=700;
const platformFeeCents=(amountCents:number)=>Math.floor((amountCents*7+50)/100);

// Phase 7 timed-auction production readiness. Everything here is gate-driven
// and closed by default: production timed auctions open only when the owner
// sets STOREFRONT_TIMED_AUCTIONS=enabled with live Stripe (mirroring the
// Phase 3 public-enrollment gate). Preview/test behavior is unchanged and
// remains governed by storefront-preview-policy.ts. No gate is opened by
// this module; it only defines how the live path must behave when opened:
// free bidding (saved payment method, no authorization hold), winner-only
// direct charge on the seller's Express account, 7% application fee,
// immediate seller payment feedback, and one-click restart after a
// definitive winner-payment failure.

type Env=Record<string,string|undefined>;

export const timedAuctionTerms='storefront-timed-auto-v1';
export const timedAuctionPurpose='soldkicks_storefront_timed_bid';
export const timedAuctionRecoveryPurpose='soldkicks_storefront_timed_recovery';

export function timedAuctionsEnabled(env:Env){
  if(env.VERCEL_ENV==='production'){
    return env.STOREFRONT_TIMED_AUCTIONS==='enabled'&&env.STRIPE_MODE==='live'
      &&Boolean(env.STRIPE_LIVE_SECRET_KEY?.trim().match(/^(rk|sk)_live_/));
  }
  return false;
}

// Livemode-aware hosted-checkout URL validation. Test sessions are only
// valid in test mode and live sessions only in live mode; a cs_test_ URL can
// never satisfy a live recovery and vice versa.
export function stripeHostedCheckoutUrl(value:unknown,livemode:boolean):string|null{
  if(typeof value!=='string')return null;
  try{
    const url=new URL(value);
    const pattern=livemode?/^\/c\/pay\/cs_live_[A-Za-z0-9_]+$/:/^\/c\/pay\/cs_test_[A-Za-z0-9_]+$/;
    return url.origin==='https://checkout.stripe.com'&&url.username===''&&url.password===''
      &&pattern.test(url.pathname)?url.href:null;
  }catch{return null;}
}

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const accountId=/^acct_[A-Za-z0-9]+$/;

// Winner-only direct charge parameters, reusing the ordinary Buy Now
// pattern: caller invokes Stripe with the seller's Stripe-Account context,
// application_fee_amount carries the approved 7% commission, and there is
// no transfer_data/on_behalf_of (that would be a platform charge).
// Non-winning bidders are never charged or authorized: bidding requires
// only a saved payment method (SetupIntent), never a hold.
export function timedAuctionWinnerCharge({attemptId,listingId,sellerId,destination,amountCents}:{
  attemptId:string;listingId:string;sellerId:string;destination:string;amountCents:number;
}){
  if(!uuid.test(attemptId)||!uuid.test(listingId)||!uuid.test(sellerId)||!accountId.test(destination)
    ||!Number.isSafeInteger(amountCents)||amountCents<50||amountCents>99_999_999){
    throw new Error('Invalid timed auction winner charge');
  }
  const feeCents=platformFeeCents(amountCents);
  return {
    stripeAccount:destination,
    params:{
      amount:amountCents,
      currency:'usd',
      capture_method:'automatic' as const,
      confirm:false,
      application_fee_amount:feeCents,
      metadata:{
        purpose:timedAuctionPurpose,
        terms:timedAuctionTerms,
        soldkicks_storefront_attempt:attemptId,
        soldkicks_storefront_listing_id:listingId,
        soldkicks_storefront_seller_id:sellerId,
        soldkicks_storefront_destination:destination,
        amount_cents:String(amountCents),
        fee_bps:String(SOLDKICKS_MARKETPLACE_FEE_BPS),
      },
    },
    feeCents,
  };
}

// Verify a retrieved intent is exactly the winner direct charge we created:
// right livemode, amount, 7% fee, no platform-charge routing fields.
export function timedAuctionIntentMatches(intent:{
  livemode:boolean;amount:number;currency:string;application_fee_amount:number|null;
  transfer_data:unknown;on_behalf_of:unknown;metadata:Record<string,string>|null;
},{attemptId,listingId,amountCents,livemode}:{
  attemptId:string;listingId:string;amountCents:number;livemode:boolean;
}){
  const feeCents=platformFeeCents(amountCents);
  return intent.livemode===livemode&&intent.amount===amountCents&&intent.currency==='usd'
    &&intent.application_fee_amount===feeCents
    &&!intent.transfer_data&&!intent.on_behalf_of
    &&intent.metadata?.purpose===timedAuctionPurpose
    &&intent.metadata?.soldkicks_storefront_attempt===attemptId
    &&intent.metadata?.soldkicks_storefront_listing_id===listingId;
}

export type SellerPaymentFeedback={
  status:'successful'|'declined'|'authentication_required'|'pending'|'canceled'|'unavailable';
  label:string;
  definitiveFailure:boolean;
};

// Immediate seller payment feedback. Pending/processing is never reported
// as successful. Only a definitive failure (declined after recovery expiry,
// or canceled with all attempts expired) enables one-click restart.
export function sellerPaymentFeedback(input:{
  settlementState?:string|null;
  stripeStatus?:string|null;
  paidAmountCents?:number|null;
  expectedAmountCents?:number|null;
}):SellerPaymentFeedback{
  const state=input.settlementState??'';
  const stripe=input.stripeStatus??'';
  if(state==='paid'||state==='succeeded'
    ||(stripe==='succeeded'&&input.paidAmountCents!=null
      &&input.paidAmountCents===input.expectedAmountCents)){
    return {status:'successful',label:'Payment successful',definitiveFailure:false};
  }
  if(stripe==='requires_action'||state==='authentication_required'){
    return {status:'authentication_required',
      label:'Additional authentication required from the winning bidder',
      definitiveFailure:false};
  }
  if(['expired','recovery_expired','failed','forfeited'].includes(state)){
    return {status:'declined',label:'Payment declined — winner did not complete payment',
      definitiveFailure:true};
  }
  if(stripe==='requires_payment_method'){
    return {status:'declined',label:'Payment declined',definitiveFailure:false};
  }
  if(state==='canceled'||state==='cancelled'||stripe==='canceled'){
    return {status:'canceled',label:'Payment canceled',definitiveFailure:true};
  }
  if(['pending','processing','attempting','attempt_started','recovery_open'].includes(state)
    ||['processing','requires_confirmation','requires_capture'].includes(stripe)){
    return {status:'pending',label:'Payment pending',definitiveFailure:false};
  }
  return {status:'unavailable',label:'Payment status unavailable',definitiveFailure:false};
}

// One-click Restart Auction / Relist eligibility: only after a definitive
// winner-payment failure, with every payment attempt resolved/expired, no
// successor listing yet, and no paid attempt. The relist preserves the
// original photos, description and listing information (existing relist
// path copies the listing); this guard prevents duplicate orders/sales by
// refusing restart while any attempt could still complete.
export function canRestartTimedAuction(input:{
  feedback:SellerPaymentFeedback;
  attemptStates:string[];
  hasSuccessorListing:boolean;
  listingModerated:boolean;
}){
  if(!input.feedback.definitiveFailure||input.hasSuccessorListing||input.listingModerated)return false;
  if(input.attemptStates.length===0)return true;
  return input.attemptStates.every(state=>
    ['expired','recovery_expired','failed','canceled','cancelled','forfeited'].includes(state));
}
