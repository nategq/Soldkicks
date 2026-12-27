import 'server-only';
import {broadcastEligibility,type BroadcastSeller} from './public-broadcast-policy';
import {publicBroadcastEntryActive} from './broadcast-host-entry.mjs';
import {admin,RequestError,syncSeller} from './server';

type HostUser={
  id:string;
  email_confirmed_at?:string|null;
  is_anonymous?:boolean;
  user_metadata?:Record<string,unknown>|null;
};
type HostProfile={id:string;seller_verified?:boolean;stripe_account_id?:string|null};

// Derive BroadcastSeller from records that already exist; nothing new is
// stored. Stripe readiness is the verified signal syncSeller() maintains
// (charges + payouts enabled, no due requirements, account ownership and
// country checked) or a ready ordinary Buy Now binding (reconciled from
// Stripe, with the seller-agreement acceptance timestamp). Agreement is the
// signup terms acceptance or that binding's accepted_at. Suspension/ban come
// from the same restriction state assertMarketplaceCanBroadcast enforces.
// Any lookup failure fails closed: the seller is reported not ready rather
// than waved through.
export async function resolveBroadcastSeller(
  user:HostUser,profile?:HostProfile,
):Promise<BroadcastSeller>{
  const seller=profile&&profile.id===user.id?profile:await syncSeller();
  const livemode=process.env.STRIPE_MODE==='live';
  const [binding,restriction]=await Promise.all([
    admin().from('ordinary_buy_now_sellers')
      .select('accepted_at,ready,livemode').eq('user_id',user.id).maybeSingle()
      .then(result=>result.error?null:result.data,()=>null),
    admin().rpc('marketplace_restriction_state',{p_user:user.id}),
  ]);
  if(restriction.error||!restriction.data){
    throw new RequestError('Live hosting is temporarily unavailable. Please try again later.',503);
  }
  const bindingMatches=binding&&binding.livemode===livemode?binding:null;
  const stripeReady=seller.seller_verified===true||bindingMatches?.ready===true;
  const termsAcceptedAt=user.user_metadata?.terms_accepted_at;
  return {
    emailConfirmed:Boolean(user.email_confirmed_at)&&!user.is_anonymous,
    sellerAgreementAccepted:Boolean(bindingMatches?.accepted_at)
      ||(typeof termsAcceptedAt==='string'&&termsAcceptedAt.length>0),
    stripeChargesEnabled:stripeReady,
    stripePayoutsEnabled:stripeReady,
    stripeRequirementsDue:!stripeReady,
    suspended:restriction.data.live?.active===true,
    banned:restriction.data.account?.active===true,
  };
}

// Gate-on host entry: returns true when the public path decided entry (and
// the caller must not fall back to pilot pinning), false when the gate is
// closed and the legacy pilot path is unchanged. Throws 403 with the
// eligibility reason/next step when the public path refuses this seller.
export async function assertPublicBroadcastHost(
  user:HostUser,profile?:HostProfile,
):Promise<boolean>{
  if(!publicBroadcastEntryActive(process.env))return false;
  const eligibility=broadcastEligibility(
    process.env,await resolveBroadcastSeller(user,profile));
  if(!eligibility.eligible){
    throw new RequestError(eligibility.reason+' '+eligibility.nextStep,403);
  }
  return true;
}
