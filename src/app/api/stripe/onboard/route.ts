import Stripe from 'stripe';
import {sandboxDirectOnboardingConfig,sandboxDirectOnboardingRequested,sandboxSellerAccountParams,sandboxSellerMatches,sandboxSellerReady} from '@/lib/soldkicks-sandbox-seller-onboarding';
import {productionStorefrontEnabled} from '../../../../lib/storefront-production-rollout.mjs';
import {z} from 'zod';
import {liveBidShipping,startLiveCardSetup} from '@/lib/live-auction-payment';
import {independentSellerComingSoon,independentSellerOnboardingEnabled,sellerOnboardingRoute,stripeCountry} from '@/lib/seller-country';
import {account,admin,endpoint,origin,stripe,viewer,RequestError,requireMarketplaceAccess,syncSeller} from '@/lib/server';

async function sandboxDirectOnboarding(action:'seller'|'payouts',country:string|undefined){
  const actor=await viewer();
  if(!actor?.email_confirmed_at)throw new RequestError('Sign in with the approved Sandbox seller.',403);
  const config=sandboxDirectOnboardingConfig(process.env,actor.id);
  if(!config||country&&country!=='US')throw new RequestError('This Sandbox seller onboarding is unavailable.',409);
  const profile=await account();
  if(profile.id!==actor.id||profile.stripe_preview_account_id||profile.stripe_account_country&&profile.stripe_account_country!=='US')
    throw new RequestError('This profile is outside the Sandbox onboarding scope.',409);
  const billing=new Stripe(config.key);
  if((await billing.accounts.retrieve(null)).id!==config.platform)
    throw new RequestError('Stripe Sandbox platform mismatch.',503);
  let id=profile.stripe_account_id;
  if(action==='payouts'&&!id)throw new RequestError('Complete Sandbox seller verification first.',403);
  const connected=id?await billing.accounts.retrieve(id):await billing.accounts.create(sandboxSellerAccountParams(actor.id),{
    idempotencyKey:'soldkicks-sandbox-direct-onboard-v1-'+actor.id,
  });
  if(!sandboxSellerMatches(connected,actor.id)||id&&connected.id!==id)
    throw new RequestError('The linked account does not match this Sandbox configuration. It was not replaced.',409);
  if(!id){
    const {data,error}=await admin().from('marketplace_profiles').update({
      stripe_account_id:connected.id,stripe_account_country:'US',seller_verified:false,
    }).eq('id',actor.id).is('stripe_account_id',null).is('stripe_preview_account_id',null).select('id').maybeSingle();
    if(error)throw error;
    if(!data)throw new RequestError('Seller setup changed. Reload and continue with the linked account.',409);
    id=connected.id;
  }
  if(action==='payouts'){
    if(!sandboxSellerReady(connected,actor.id))throw new RequestError('Complete Sandbox seller verification first.',403);
    return {url:'https://dashboard.stripe.com/'+id+'/test/dashboard'};
  }
  const link=await billing.accountLinks.create({account:id,type:'account_onboarding',
    refresh_url:config.origin+'/profile?view=seller',return_url:config.origin+'/api/stripe/onboard'});
  const url=new URL(link.url);
  if(url.origin!=='https://connect.stripe.com'||url.username||url.password)
    throw new RequestError('Stripe did not return a trusted hosted onboarding link.',503);
  return {url:url.href};
}

export const POST=endpoint(async request=>{
  const profile=await account();
  const parsed=z.union([z.object({action:z.enum(['card','payouts']),returnRoomId:z.uuid().optional()}).strict(),
    z.object({action:z.literal('seller'),country:z.string().regex(/^[A-Z]{2}$/).optional(),returnRoomId:z.uuid().optional()}).strict(),
    z.object({action:z.literal('storefront_card'),listingId:z.uuid()}).strict(),
    z.object({action:z.literal('live_card'),returnRoomId:z.uuid().optional(),consent:z.literal(true),shipping:liveBidShipping}).strict(),
  ]).parse(await request.json());
  if((parsed.action==='seller'||parsed.action==='payouts')&&!independentSellerOnboardingEnabled(process.env)){
    throw new RequestError(independentSellerComingSoon,409);
  }
  if(productionStorefrontEnabled()&&['card','storefront_card','live_card'].includes(parsed.action))
    throw new RequestError('Saved-card setup is unavailable on this storefront. Official Drops use live Checkout.',409);
  if(parsed.action!=='payouts')await requireMarketplaceAccess(profile.id);
  if(sandboxDirectOnboardingRequested(process.env)&&(parsed.action==='seller'||parsed.action==='payouts')){
    return sandboxDirectOnboarding(parsed.action,parsed.action==='seller'?parsed.country:undefined);
  }
  if(parsed.action==='live_card')return {url:await startLiveCardSetup(profile,parsed.shipping,parsed.returnRoomId)};
  const {action}=parsed;
  const returnRoomId='returnRoomId' in parsed?parsed.returnRoomId:undefined;
  const client=admin();
  let storefrontReturn:string|null=null;
  if(action==='storefront_card'){
    if(process.env.STRIPE_MODE!=='test')throw new RequestError('Test card setup is only available in Preview.',409);
    const {data,error}=await client.from('sneaker_listings').select('seller_id,status,moderated_at,storefront_duration_seconds,storefront_starts_at,ends_at').eq('id',parsed.listingId).maybeSingle();
    if(error)throw error;
    const now=Date.now();
    if(!data||data.moderated_at||data.seller_id===profile.id||data.status!=='active'||data.storefront_duration_seconds==null||
      !data.storefront_starts_at||!data.ends_at||Date.parse(data.storefront_starts_at)>now||Date.parse(data.ends_at)<=now)
      throw new RequestError('This Preview auction is unavailable.',409);
    await requireMarketplaceAccess(data.seller_id);
    storefrontReturn='/marketplace?listing='+encodeURIComponent(parsed.listingId);
  }
  const billing=stripe();
  if (action==='payouts') {
    const seller=await syncSeller();
    if(!seller.seller_verified || !seller.stripe_account_id) throw new RequestError('Complete seller verification first',403);
    const link=await billing.accounts.createLoginLink(seller.stripe_account_id);
    return {url:link.url};
  }
  if (action==='seller') {
    const mode=process.env.STRIPE_MODE;
    const selection=sellerOnboardingRoute({
      mode,requested:parsed.country,linked:Boolean(profile.stripe_account_id),previewCountry:profile.stripe_preview_country??null,
    });
    if(selection.kind==='unavailable')throw new RequestError('Seller onboarding is not available for this country in this mode.',409);
    if(selection.kind==='locked')throw new RequestError('Your linked Stripe account country cannot be changed here.',409);
    const onCreateError=(error:unknown)=>{
      const e=error as {type?:string;code?:string;message?:string;requestId?:string};
      console.error('Seller account creation failed',{testMode:mode!=='live',type:e.type,code:e.code,message:e.message,requestId:e.requestId});
      throw new RequestError('Stripe seller account creation failed. Contact support with the Stripe request reference: '+(e.requestId||'unavailable'),503);
    };
    const testController={
      fees:{payer:'application'},
      losses:{payments:'stripe'},
      requirement_collection:'stripe',
      stripe_dashboard:{type:'express'},
    } as const;
    const capabilities={card_payments:{requested:true},transfers:{requested:true}};
    const linkFor=(stripeAccount:string)=>billing.accountLinks.create({
      account:stripeAccount,type:'account_onboarding',refresh_url:origin()+'/profile?view=seller',return_url:origin()+'/api/stripe/onboard',
    });
    if(selection.kind==='preview'){
      // The policy allows this branch only with STRIPE_MODE=test. Never link a
      // foreign Sandbox account as the canonical seller or verify it for sales.
      const previewId=profile.stripe_preview_account_id;
      const sandbox=previewId?await billing.accounts.retrieve(previewId):await billing.accounts.create({
        controller:testController,country:selection.country,capabilities,
        metadata:{profile_id:profile.id,soldkicks_country_preview:'true'},
      },{idempotencyKey:'seller-country-preview-'+profile.id}).catch(onCreateError);
      if(sandbox.metadata?.profile_id!==profile.id||sandbox.metadata?.soldkicks_country_preview!=='true'||
        stripeCountry(sandbox.country)!==selection.country){
        throw new RequestError('The Preview account country could not be verified. Contact support.',409);
      }
      if(!previewId){
        const {data,error}=await client.from('marketplace_profiles').update({
          stripe_preview_account_id:sandbox.id,stripe_preview_country:sandbox.country,
        }).eq('id',profile.id).is('stripe_account_id',null).is('stripe_preview_account_id',null).select('id').maybeSingle();
        if(error)throw error;
        if(!data)throw new RequestError('Seller setup changed. Refresh your profile and continue with the linked account.',409);
      }
      return {url:(await linkFor(sandbox.id)).url};
    }

    let id=profile.stripe_account_id;
    const previous=id;
    // Match stripe(): only an explicit live mode selects live behavior.
    const testMode=mode!=='live';
    if (id) {
      try {
        const existing=await billing.accounts.retrieve(id);
        if(existing.metadata?.profile_id!==profile.id) throw new RequestError('Seller account does not match this profile. Contact support.',409);
        const actualCountry=stripeCountry(existing.country);
        const storedCountry=stripeCountry(profile.stripe_account_country);
        if((actualCountry&&actualCountry!==selection.country)||(storedCountry&&storedCountry!==selection.country)){
          throw new RequestError('Your linked Stripe account country cannot be changed here.',409);
        }
      } catch(error) {
        const e=error as {code?:string;statusCode?:number};
        if(!testMode||profile.seller_verified||(e.code!=='resource_missing'&&e.code!=='account_invalid'&&e.statusCode!==404)) throw error;
        id=null;
      }
    }
    if (!id) {
      const connected=await billing.accounts.create({
        ...(testMode?{controller:testController}:{type:'express' as const}),
        country:selection.country,
        capabilities,
        metadata:{profile_id:profile.id},
      },{idempotencyKey:(testMode?'seller-test-controller-':'seller-')+profile.id+(previous?'-replace-'+previous:'')}).catch(onCreateError);
      if(connected.metadata?.profile_id!==profile.id||stripeCountry(connected.country)!==selection.country)
        throw new RequestError('The Stripe account country could not be verified. Contact support.',409);
      id=connected.id;
      const update=client.from('marketplace_profiles').update({
        stripe_account_id:id,stripe_account_country:connected.country,seller_verified:false,
      }).eq('id',profile.id);
      const canonical=previous?update.eq('stripe_account_id',previous):update.is('stripe_account_id',null);
      const {data,error}=await (mode==='test'?canonical.is('stripe_preview_account_id',null):canonical).select('id').maybeSingle();
      if (error) throw error;
      if (!data)throw new RequestError('Seller setup changed. Refresh your profile and continue with the linked account.',409);
    }
    const link=await linkFor(id);
    return {url:link.url};
  }
  let customer=profile.stripe_customer_id;
  if (!customer) {
    customer=(await billing.customers.create({metadata:{profile_id:profile.id}},{idempotencyKey:'buyer-'+profile.id})).id;
    const {error}=await client.from('marketplace_profiles').update({stripe_customer_id:customer}).eq('id',profile.id);
    if (error) throw error;
  }
  const returnPath=storefrontReturn??(returnRoomId?'/live/'+returnRoomId:'/profile');
  const session=await billing.checkout.sessions.create({customer,mode:'setup',currency:'usd',allowed_payment_method_types:['card'],
    success_url:origin()+returnPath+(storefrontReturn?'&card=complete':returnRoomId?'?card=complete':'?view=settings&card=complete'),
    cancel_url:origin()+returnPath+(storefrontReturn||returnRoomId?'':'?view=settings')});
  if(storefrontReturn&&session.livemode)throw new Error('Preview card setup returned an unexpected live session');
  return {url:session.url};
});

export async function GET() {
  if (!(await viewer())) return Response.redirect(origin()+'/login',303);
  if(sandboxDirectOnboardingRequested(process.env)){
    const actor=await viewer();
    const config=actor?.email_confirmed_at?sandboxDirectOnboardingConfig(process.env,actor.id):null;
    if(!actor||!config)return new Response('Sandbox onboarding unavailable',{status:404});
    const profile=await account();
    if(profile.id===actor.id&&profile.stripe_account_id){
      const billing=new Stripe(config.key);
      if((await billing.accounts.retrieve(null)).id!==config.platform)return new Response('Sandbox onboarding unavailable',{status:409});
      const connected=await billing.accounts.retrieve(profile.stripe_account_id);
      if(connected.id===profile.stripe_account_id&&sandboxSellerMatches(connected,actor.id)){
        const {error}=await admin().from('marketplace_profiles').update({seller_verified:sandboxSellerReady(connected,actor.id)})
          .eq('id',actor.id).eq('stripe_account_id',connected.id);
        if(error)throw error;
      }
    }
    return Response.redirect(config.origin+'/profile?view=seller',303);
  }
  if(independentSellerOnboardingEnabled(process.env))await syncSeller();
  return Response.redirect(origin()+'/profile?view=seller',303);
}
