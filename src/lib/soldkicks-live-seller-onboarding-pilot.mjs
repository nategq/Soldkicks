// Pure, dormant pilot contract. Callers own authentication and persistence.
import {pinnedSoldKicksProductionAdmin} from './soldkicks-admin-access.mjs';

const platformId='acct_1UhWcfL3kS8Xmdg8';
const site='https://soldkicks.com';
export const liveSellerPilotEntryPath='/profile/stripe-seller-pilot';
export const liveSellerPilotConsentVersion='soldkicks-live-direct-onboarding-v1';
const database='https://aloahvgxogdhyflipppr.supabase.co';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const accountId=/^acct_[A-Za-z0-9]{4,100}$/;
const marker='soldkicks_live_direct_pilot_v1';
const controller=()=>({
  fees:{payer:'account'},losses:{payments:'stripe'},
  requirement_collection:'stripe',stripe_dashboard:{type:'full'},
});

// Use only a separate restricted live key; retrieve the platform and seller
// account using that same client. Do not use legacy/global Stripe clients.
export function liveSellerPilotStripeContext(env) {
  const key=env?.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY;
  if(env?.VERCEL_ENV!=='production'||env.STRIPE_MODE!=='test'||env.NEXT_PUBLIC_APP_URL!==site||
    env.NEXT_PUBLIC_SUPABASE_URL!==database||env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT!=='enabled'||
    !uuid.test(env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE??'')||
    !/^rk_live_[A-Za-z0-9]{16,}$/.test(key??'')||[env.STRIPE_LIVE_SECRET_KEY,env.STRIPE_SECRET_KEY].includes(key))return null;
  return {platformAccountId:platformId,keyEnvName:'SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY'};
}
// Optional separate slot; never replace or broaden the original pilot identity.
export function configuredAlternateLiveSellerPilotProfile(env){
  const primary=env?.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE;
  const alternate=env?.SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_PROFILE;
  const owner=pinnedSoldKicksProductionAdmin(env);
  if(!owner||!uuid.test(primary??'')||typeof alternate!=='string'||!uuid.test(alternate)||alternate===primary||alternate===owner)return null;
  return alternate;
}
export function liveSellerPilotEntryAllowed(env,viewer){
  return Boolean(liveSellerPilotStripeContext(env)&&(viewer?.id===env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE||
    (typeof viewer?.id==='string'&&viewer.id===configuredAlternateLiveSellerPilotProfile(env)))&&
    typeof viewer.email_confirmed_at==='string'&&Number.isFinite(Date.parse(viewer.email_confirmed_at)));
}

// This capability authorizes new alternate creation only. A separately bound
// account can still be inspected or resumed after the capability is withdrawn.
export function liveSellerPilotCreationAllowed(env,viewer){
  if(!liveSellerPilotEntryAllowed(env,viewer))return false;
  return viewer.id===env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE||
    env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_CREATE_PROFILE===viewer.id;
}

// Read-only and scoped to the authenticated profile. A historical Official
// listing also excludes the account; this never changes listing ownership.
export async function sellerPilotOwnsOfficialInventory(db,actorId){
  const {data,error}=await db.from('sneaker_listings').select('id')
    .eq('seller_id',actorId).eq('is_official',true).limit(1).maybeSingle();
  if(error)throw error;
  return Boolean(data);
}

export function safeSellerPilotHostedUrl(value){
  if(typeof value!=='string'||value.includes('\\'))return null;
  try{
    const url=new URL(value);
    return url.origin==='https://connect.stripe.com'&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}

function verifiedEnrollment({env,viewer,profile,platform,enrollment}){
  if(!liveSellerPilotEntryAllowed(env,viewer)||
    profile?.id!==viewer.id||platform?.id!==platformId||platform.charges_enabled!==true||platform.payouts_enabled!==true||
    enrollment?.profileId!==viewer.id||enrollment.country!=='US'||
    enrollment.ownerApproved!==true||enrollment.sellerInitiated!==true)return null;
  return viewer.id;
}

// Stripe may prune idempotency keys after 24h; fail closed significantly earlier
// and reconcile the first account manually after an uncertain response.
export function livePilotCreationRetryAllowed(consentedAt,now=Date.now()){
  if(typeof consentedAt!=='string')return false;
  const elapsed=now-Date.parse(consentedAt);
  return Number.isFinite(elapsed)&&elapsed>=0&&elapsed<12*60*60*1000;
}

// Enrollment must come from a trusted server-only store, never request JSON.
// Reserve durably before create, then CAS-bind the exact returned account ID.
// Stripe requires both capabilities for registration; payment routing stays separate.
export function planLiveSellerPilotCreate(ctx){
  const id=verifiedEnrollment(ctx);
  if(!id||!liveSellerPilotCreationAllowed(ctx.env,ctx.viewer)||ctx.profile.stripe_account_id||ctx.enrollment.connectedAccountId)return null;
  return {params:{country:'US',controller:controller(),capabilities:{card_payments:{requested:true},transfers:{requested:true}},
    metadata:{profile_id:id,soldkicks_direct_scope:marker}},
    options:{idempotencyKey:'soldkicks-live-direct-pilot-v1-'+id}};
}

// Stripe v1 Accounts lack a universal livemode boolean: the trusted client is
// mandatory, and inputs must be Stripe readbacks, not browser or webhook data.
const pilotTaskGroups=Object.freeze({
  website:['business_profile.url'],
  phone:['business_profile.support_phone'],
  bank:['external_account'],
  agreement:['tos_acceptance.date','tos_acceptance.ip'],
});
export const pilotTaskCodes=Object.freeze([...Object.keys(pilotTaskGroups),'other']);
const knownTasks=new Set(Object.values(pilotTaskGroups).flat());

// Only expose safe grouped labels; Stripe field names and KYC data stay server-side.
export function publicSellerPilotTasks(c){
  const r=c?.requirements;
  const arrays=(...items)=>items.flatMap(item=>Array.isArray(item)?item:[]);
  const due=new Set(arrays(r?.currently_due,r?.past_due));
  const pending=new Set(arrays(r?.pending_verification));
  const actionable=[...due].filter(item=>!pending.has(item));
  const tasks=Object.entries(pilotTaskGroups).filter(([,keys])=>keys.some(k=>actionable.includes(k))).map(([k])=>k);
  if(actionable.some(k=>!knownTasks.has(k)))tasks.push('other');
  return {tasks,reviewing:pending.size>0||r?.disabled_reason==='requirements.pending_verification'};
}

export function inspectLiveSellerPilot(ctx){
  const id=verifiedEnrollment(ctx);
  const {connected:c,enrollment}=ctx;
  if(!id||!accountId.test(enrollment.connectedAccountId??'')||c?.id!==enrollment.connectedAccountId||
    c.id===platformId||c.livemode===false||c.country!=='US'||c.metadata?.profile_id!==id||
    c.metadata?.soldkicks_direct_scope!==marker||
    c.controller?.fees?.payer!=='account'||c.controller?.losses?.payments!=='stripe'||
    c.controller?.requirement_collection!=='stripe'||c.controller?.stripe_dashboard?.type!=='full'||
    (ctx.profile.stripe_account_id&&ctx.profile.stripe_account_id!==c.id))return null;
  const ready=c.charges_enabled===true&&c.payouts_enabled===true&&c.details_submitted===true&&
    c.capabilities?.card_payments==='active'&&c.capabilities?.transfers==='active'&&c.requirements?.disabled_reason===null&&
    ['currently_due','past_due','pending_verification'].every(k=>Array.isArray(c.requirements?.[k])&&!c.requirements[k].length);
  return {connectedAccountId:c.id,readiness:ready?'verified':'requirements_pending',
    onboardingLinkParams:ready?null:{account:c.id,type:'account_onboarding',
      refresh_url:site+liveSellerPilotEntryPath,return_url:site+liveSellerPilotEntryPath+'?returned=1'}};
}
