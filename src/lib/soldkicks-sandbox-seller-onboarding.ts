import type Stripe from 'stripe';

const sandboxId='acct_1UhOA1LgC2aFSiLC';
const sandboxDb='https://uorfkmptxsgwdkezacyc.supabase.co';
const tag='soldkicks_sandbox_direct_onboarding_v1';

export function sandboxDirectOnboardingRequested(env:Record<string,string|undefined>){
  return env.SOLDKICKS_DIRECT_SANDBOX_ONBOARDING==='enabled';
}

export function sandboxDirectOnboardingConfig(env:Record<string,string|undefined>,actorId:string){
  const key=env.SOLDKICKS_CONNECT_SANDBOX_KEY;
  const host=env.VERCEL_URL;
  if(!sandboxDirectOnboardingRequested(env)||env.VERCEL_ENV!=='preview'||env.STRIPE_MODE!=='test'||
    env.NEXT_PUBLIC_SUPABASE_URL!==sandboxDb||!key||!/^(sk|rk)_test_[A-Za-z0-9]{8,}$/.test(key)||
    !host||!/^soldkicks-[a-z0-9-]+\.vercel\.app$/.test(host)||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(actorId)||
    env.SOLDKICKS_DIRECT_SANDBOX_ONBOARDING_PROFILE!==actorId)return null;
  return {key,origin:'https://'+host,platform:sandboxId};
}

// Stripe requires both capabilities on this account. This does not change charge routing.
export function sandboxSellerAccountParams(profileId:string):Stripe.AccountCreateParams{
  return {country:'US',controller:{
    fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'},
  },capabilities:{card_payments:{requested:true},transfers:{requested:true}},metadata:{profile_id:profileId,soldkicks_onboarding_scope:tag}};
}

export function sandboxSellerMatches(connected:Stripe.Account,profileId:string){
  return connected.id!==sandboxId&&connected.country==='US'&&connected.metadata?.profile_id===profileId&&
    connected.metadata?.soldkicks_onboarding_scope===tag&&connected.controller?.fees?.payer==='account'&&
    connected.controller?.losses?.payments==='stripe'&&connected.controller?.requirement_collection==='stripe'&&
    connected.controller?.stripe_dashboard?.type==='full';
}

export function sandboxSellerReady(connected:Stripe.Account,profileId:string){
  return sandboxSellerMatches(connected,profileId)&&connected.charges_enabled===true&&connected.payouts_enabled===true&&
    connected.details_submitted===true&&connected.capabilities?.card_payments==='active'&&connected.capabilities?.transfers==='active'&&
    connected.requirements?.disabled_reason===null&&
    [connected.requirements?.currently_due,connected.requirements?.past_due,connected.requirements?.pending_verification]
      .every(values=>Array.isArray(values)&&values.length===0);
}
