// Phase 7 public seller broadcasting policy (owner directive 2026-12-26):
// any eligible customer can register, become a verified seller, and host
// their own live auctions. No follower-count or previous-sales requirements
// for new sellers, and broadcasting is never permanently restricted to a
// single pilot account or administrator. The public gate is closed by
// default; opening it is a deliberate owner decision after prerequisites
// (backup/restore, tax, hosted E2E). Until then the existing pilot path is
// unchanged. This module defines eligibility, moderation and emergency
// controls so the unlock is a gate flip, not a rebuild.

type Env=Record<string,string|undefined>;

export function publicSellerBroadcastEnabled(env:Env){
  if(env.VERCEL_ENV==='production'){
    return env.SOLDKICKS_PUBLIC_SELLER_BROADCAST==='enabled'&&env.STRIPE_MODE==='live';
  }
  return env.SOLDKICKS_PUBLIC_SELLER_BROADCAST==='enabled'&&env.STRIPE_MODE==='test'
    &&(env.VERCEL_ENV==='preview'||env.NODE_ENV!=='production');
}

// Owner emergency control: a single kill switch that stops new broadcasts
// immediately without touching existing orders or payments.
export function broadcastEmergencyStop(env:Env){
  return env.SOLDKICKS_BROADCAST_EMERGENCY_STOP==='enabled';
}

export type BroadcastSeller={
  emailConfirmed:boolean;
  sellerAgreementAccepted:boolean;
  stripeChargesEnabled:boolean;
  stripePayoutsEnabled:boolean;
  stripeRequirementsDue:boolean;
  suspended:boolean;
  banned:boolean;
  // Deliberately not eligibility inputs: followerCount, previousSales.
};

export type BroadcastEligibility=
  |{eligible:true}
  |{eligible:false;reason:string;nextStep:string};

// Eligibility = verified identity via Stripe Connect onboarding readiness
// (charges + payouts enabled, no due requirements), confirmed email, and
// accepted seller agreement. Suspension/ban (moderation or fraud) blocks
// hosting. Nothing else — in particular no audience or sales history.
export function broadcastEligibility(env:Env,seller:BroadcastSeller):BroadcastEligibility{
  if(broadcastEmergencyStop(env)){
    return {eligible:false,reason:'Live broadcasting is temporarily paused by SoldKicks.',
      nextStep:'Please try again later.'};
  }
  if(!publicSellerBroadcastEnabled(env)){
    return {eligible:false,reason:'Public live broadcasting is not open yet.',
      nextStep:'Complete seller verification so you are ready when it opens.'};
  }
  if(seller.banned){
    return {eligible:false,reason:'This account cannot host live auctions.',
      nextStep:'Contact SoldKicks support if you believe this is an error.'};
  }
  if(seller.suspended){
    return {eligible:false,reason:'Live hosting is suspended for this account.',
      nextStep:'Resolve the outstanding moderation or payment issue to host again.'};
  }
  if(!seller.emailConfirmed){
    return {eligible:false,reason:'Confirm your email address to host live auctions.',
      nextStep:'Open the confirmation link we emailed you.'};
  }
  if(!seller.sellerAgreementAccepted){
    return {eligible:false,reason:'Accept the SoldKicks seller agreement to host live auctions.',
      nextStep:'Review and accept the seller agreement in seller setup.'};
  }
  if(!seller.stripeChargesEnabled||!seller.stripePayoutsEnabled||seller.stripeRequirementsDue){
    return {eligible:false,
      reason:'Complete Stripe identity verification and payout setup to host live auctions.',
      nextStep:'Finish Stripe Connect onboarding in seller setup.'};
  }
  return {eligible:true};
}

// Moderation actions available to hosts (in their own room), viewers
// (report/block for themselves) and the owner/admin (platform-wide,
// including suspension and emergency stop). Hosts can never see or act on
// a viewer's private payment information.
export type ModerationAction='report'|'block'|'mute'|'remove_from_room'|'suspend_host'|'emergency_stop';

export function moderationActionsFor(role:'viewer'|'host'|'admin'):ModerationAction[]{
  switch(role){
    case 'viewer':return ['report','block'];
    case 'host':return ['report','block','mute','remove_from_room'];
    case 'admin':return ['report','block','mute','remove_from_room','suspend_host','emergency_stop'];
  }
}

// Fraud-prevention guard for bidding eligibility in public rooms: verified
// account, eligible saved payment method, not suspended/banned, and no
// unresolved definitive payment failures. Free bidding — no hold.
export function biddingEligibility(input:{
  emailConfirmed:boolean;
  hasSavedPaymentMethod:boolean;
  suspended:boolean;
  banned:boolean;
  unresolvedPaymentFailures:number;
}){
  if(input.banned)return {eligible:false,reason:'This account cannot bid.'};
  if(input.suspended)return {eligible:false,reason:'Bidding is suspended for this account.'};
  if(!input.emailConfirmed)return {eligible:false,reason:'Confirm your email address to bid.'};
  if(!input.hasSavedPaymentMethod){
    return {eligible:false,reason:'Add an eligible saved payment method to bid. Bidding is free; only the winner is charged.'};
  }
  if(input.unresolvedPaymentFailures>0){
    return {eligible:false,reason:'Resolve your outstanding auction payment before bidding again.'};
  }
  return {eligible:true,reason:'Free bidding — only the winning bidder is charged.'};
}

