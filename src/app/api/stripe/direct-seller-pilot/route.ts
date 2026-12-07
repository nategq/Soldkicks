import Stripe from 'stripe';
import {z} from 'zod';
import {admin,endpoint,requireMarketplaceAccess,RequestError,validRequestOrigin,viewer} from '@/lib/server';
import {inspectLiveSellerPilot,livePilotCreationRetryAllowed,liveSellerPilotConsentVersion,liveSellerPilotCreationAllowed,liveSellerPilotEntryAllowed,liveSellerPilotStripeContext,planLiveSellerPilotCreate,publicSellerPilotTasks,safeSellerPilotHostedUrl,sellerPilotOwnsOfficialInventory} from '@/lib/soldkicks-live-seller-onboarding-pilot.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const consent=liveSellerPilotConsentVersion;
const table='soldkicks_live_direct_seller_pilot';
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'private, no-store'}});
const unavailable=()=>new RequestError('Seller onboarding pilot unavailable.',404);

async function context(request:Request){
  const scope=liveSellerPilotStripeContext(process.env);
  if(!scope||new URL(request.url).origin!=='https://soldkicks.com')throw unavailable();
  const actor=await viewer();
  if(!actor||!liveSellerPilotEntryAllowed(process.env,actor))throw unavailable();
  await requireMarketplaceAccess(actor.id,true);
  const client=admin();
  const {data:profile,error}=await client.from('marketplace_profiles').select('id,stripe_account_id').eq('id',actor.id).single();
  if(error)throw error;
  // Leave previously linked legacy sellers entirely alone, even if eligible.
  if(!profile||profile.id!==actor.id||profile.stripe_account_id||await sellerPilotOwnsOfficialInventory(client,actor.id))throw unavailable();
  return {scope,actor,client,profile};
}

export const POST=endpoint(async request=>{
  const ctx=await context(request);
  // Stripe Account Links go only to the current authenticated seller.
  if(!validRequestOrigin(request)||request.headers.get('origin')!=='https://soldkicks.com')throw new RequestError('Invalid request origin.',403);
  const info=z.object({consent:z.literal(consent),country:z.literal('US')}).strict().parse(await request.json());
  const {scope,actor,client,profile}=ctx;
  const creationAllowed=liveSellerPilotCreationAllowed(process.env,actor);
  if(!creationAllowed){
    const existing=await client.from(table).select('stripe_account_id').eq('profile_id',actor.id).maybeSingle();
    if(existing.error)throw existing.error;
    if(!existing.data?.stripe_account_id)return {state:'approval_required'};
  }
  const billing=new Stripe(process.env[scope.keyEnvName]!,{maxNetworkRetries:1,timeout:12000});
  const platform=await billing.accounts.retrieve(null);
  if(platform.id!==scope.platformAccountId||!platform.charges_enabled||!platform.payouts_enabled)throw unavailable();
  // First reserve the seller's explicit US consent; no identity or bank data is retained by the app.
  if(creationAllowed){
    const reserve=await client.from(table).upsert({profile_id:actor.id,consent_version:info.consent},
      {onConflict:'profile_id',ignoreDuplicates:true});
    if(reserve.error)throw reserve.error;
  }
  const selected=await client.from(table).select('stripe_account_id,consent_version,consent_at').eq('profile_id',actor.id).single();
  if(selected.error)throw selected.error;
  if(selected.data.consent_version!==consent)throw unavailable();
  let linked=selected.data.stripe_account_id as string|null;
  const read=(connectedAccountId:string|null)=>({env:process.env,viewer:actor,profile,platform,
    enrollment:{profileId:actor.id,country:'US',ownerApproved:true,sellerInitiated:true,connectedAccountId}});
  if(!linked){
    if(!creationAllowed)return {state:'approval_required'};
    if(!livePilotCreationRetryAllowed(selected.data.consent_at))
      throw new RequestError('Seller onboarding needs support to reconcile a previous attempt.',409);
    if(await sellerPilotOwnsOfficialInventory(client,actor.id))throw unavailable();
    const plan=planLiveSellerPilotCreate(read(null));
    if(!plan)throw unavailable();
    const created=await billing.accounts.create(plan.params as Stripe.AccountCreateParams,plan.options);
    if(!inspectLiveSellerPilot({...read(created.id),connected:created}))throw unavailable();
    const bound=await client.from(table).update({stripe_account_id:created.id}).eq('profile_id',actor.id)
      .is('stripe_account_id',null).select('stripe_account_id').maybeSingle();
    if(bound.error)throw bound.error;
    if(!bound.data){
      const earlier=await client.from(table).select('stripe_account_id').eq('profile_id',actor.id).single();
      if(earlier.error)throw earlier.error;
      if(earlier.data.stripe_account_id!==created.id)throw unavailable();
    }
    linked=created.id;
  }
  const verified=inspectLiveSellerPilot({...read(linked),connected:await billing.accounts.retrieve(linked)});
  if(!verified)throw unavailable();
  if(!verified.onboardingLinkParams)return {state:'verified'};
  const link=await billing.accountLinks.create(verified.onboardingLinkParams as Stripe.AccountLinkCreateParams);
  const url=safeSellerPilotHostedUrl(link.url);
  if(!url)
    throw new RequestError('Stripe did not return a trusted hosted onboarding link.',503);
  return {state:'requirements_pending',url};
});

export async function GET(request:Request){
  try{
    const {scope,actor,client,profile}=await context(request);
    const selected=await client.from(table).select('stripe_account_id,consent_version,consent_at').eq('profile_id',actor.id).maybeSingle();
    if(selected.error)throw selected.error;
    if(!selected.data?.stripe_account_id)return json({state:liveSellerPilotCreationAllowed(process.env,actor)?'not_started':'approval_required'});
    if(selected.data.consent_version!==consent)throw unavailable();
    const billing=new Stripe(process.env[scope.keyEnvName]!,{maxNetworkRetries:1,timeout:12000});
    const platform=await billing.accounts.retrieve(null);
    if(platform.id!==scope.platformAccountId||!platform.charges_enabled||!platform.payouts_enabled)throw unavailable();
    const connected=await billing.accounts.retrieve(selected.data.stripe_account_id);
    const checked=inspectLiveSellerPilot({env:process.env,viewer:actor,profile,platform,
      connected,
      enrollment:{profileId:actor.id,country:'US',ownerApproved:true,sellerInitiated:true,connectedAccountId:selected.data.stripe_account_id}});
    return checked?json({state:checked.readiness,...publicSellerPilotTasks(connected)}):json({error:'Seller onboarding pilot unavailable.'},404);
  }catch(error){
    if(error instanceof RequestError)return json({error:error.message},error.status);
    return json({error:'Seller onboarding pilot temporarily unavailable.'},503);
  }
}
