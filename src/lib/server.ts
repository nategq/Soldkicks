import {requiresMarketplaceTradeAccess,requiresMarketplaceWriteAccess} from './marketplace-access-policy';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { StreamClient } from '@stream-io/node-sdk';
import Stripe from 'stripe';
import { ZodError } from 'zod';
import {stripeApiKey} from './stripe-environment';
import {sandboxSellerReadDiagnostic,sellerStudioReadinessScope} from './seller-studio-sandbox-readiness.mjs';
import {sellerCountryCanList,stripeCountry} from './seller-country';

export function configured() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export async function db() {
  const jar = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll(values) {
        try { values.forEach(({name,value,options}) => jar.set(name,value,options)); }
        catch { /* Read-only server components refresh through the proxy. */ }
      },
    },
  });
}

export function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: {persistSession:false, autoRefreshToken:false},
  });
}

export async function viewer() {
  if (!configured()) return null;
  const {data} = await (await db()).auth.getUser();
  return data.user;
}

export function origin() {
  return new URL(process.env.NEXT_PUBLIC_APP_URL!).origin;
}

export function validRequestOrigin(request:Request) {
  const supplied=request.headers.get('origin');
  if (!supplied) return false;
  if (supplied==='https://soldkicks.com' || supplied==='https://www.soldkicks.com') return true;
  if (process.env.NEXT_PUBLIC_APP_URL && supplied===origin()) return true;

  // Vercel supplies these exact hostnames for this deployment and its branch alias.
  if (process.env.VERCEL_ENV!=='preview') return false;
  return [process.env.VERCEL_URL,process.env.VERCEL_BRANCH_URL].some(
    host=>host && /^[a-z0-9-]+\.vercel\.app$/.test(host) && supplied===`https://${host}`,
  );
}

export const video = () => new StreamClient(process.env.STREAM_API_KEY!,process.env.STREAM_API_SECRET!);
export function stripe() {
  return new Stripe(stripeApiKey(process.env));
}

// Use a stored order's mode, never a mode supplied by the buyer.
export function stripeForMode(live:boolean) {
  if(live&&process.env.VERCEL_ENV!=='production')throw new Error('Live Stripe is restricted to production');
  return new Stripe(stripeApiKey(process.env,live));
}

export class RequestError extends Error {
  constructor(message: string, readonly status=400) { super(message); }
}

export function endpoint(run: (request: Request) => Promise<unknown>, allowGuest=false) {
  return async (request: Request) => {
    try {
      const readWithoutOrigin=request.method==='GET'&&!request.headers.has('origin')
        && ['same-origin',null].includes(request.headers.get('sec-fetch-site'));
      if (!readWithoutOrigin&&!validRequestOrigin(request)) throw new RequestError('Invalid request origin',403);
      const user = await viewer();
      if (!user && !allowGuest) throw new RequestError('Log in to continue',401);
      const path=new URL(request.url).pathname;
      if(user&&requiresMarketplaceWriteAccess(request.method,path))
        await requireMarketplaceAccess(user.id,requiresMarketplaceTradeAccess(request.method,path));
      return Response.json(await run(request));
    } catch (error) {
      if (error instanceof RequestError) return Response.json({error:error.message},{status:error.status});
      if (error instanceof ZodError || error instanceof SyntaxError) return Response.json({error:'Invalid request data'},{status:400});
      console.error(error);
      return Response.json({error:'Service unavailable. Please try again.'},{status:503});
    }
  };
}

export async function requireMarketplaceAccess(id:string,trade=false){
  const result=await admin().rpc('marketplace_account_is_banned',{p_user:id});
  if(result.error)throw result.error;
  if(result.data!==false)throw new RequestError('This account is restricted from marketplace activity. See Account Notices in your profile.',403);
  if(trade){
    const scope=await admin().rpc('marketplace_user_trade_restricted',{p_user:id});
    if(scope.error)throw scope.error;
    if(scope.data!==false)throw new RequestError('This account cannot list or bid. See Account Notices in your profile.',403);
  }
}

export async function requireListingTradeAccess(listingId:string,buyerId:string){
  const result=await admin().rpc('marketplace_listing_allows_new_trade',{p_listing:listingId,p_buyer:buyerId});
  if(result.error)throw result.error;
  if(result.data!==true)throw new RequestError('This listing is unavailable.',409);
}

export async function account() {
  const user = await viewer();
  if (!user) throw new RequestError('Log in to continue',401);
  const {data,error} = await admin().from('marketplace_profiles').select('*').eq('id',user.id).single();
  if (error) throw error;
  return data;
}

// Sandbox onboarding may finish before Stripe enables capabilities. Never relax live checks.
export function sellerReady(seller: Stripe.Account) {
  return sellerCountryCanList(stripeCountry(seller.country))&&Boolean(seller.charges_enabled && seller.payouts_enabled ||
    process.env.STRIPE_MODE === 'test' && seller.details_submitted &&
    seller.requirements && seller.requirements.currently_due?.length === 0 &&
    seller.requirements.past_due?.length === 0 && !seller.requirements.disabled_reason);
}
export async function syncSeller(purpose?:'seller-studio') {
  const profile = await account();
  if (!profile.stripe_account_id) return {...profile,seller_verified:false};
  const scope=purpose==='seller-studio'
    ?sellerStudioReadinessScope(process.env,profile.stripe_account_id):'standard';
  if(scope==='unavailable')return {...profile,seller_verified:false};
  try {
    // The narrow Preview path can only read the already-linked fixture's
    // account. Never use its key for onboarding, payouts, or customer actions.
    const readinessStripe=scope==='sandbox'
      ?new Stripe(process.env.SOLDKICKS_CONNECT_SANDBOX_KEY!,{timeout:7000,maxNetworkRetries:0}):stripe();
    const seller = await readinessStripe.accounts.retrieve(profile.stripe_account_id);
    if(scope==='sandbox'&&seller.id!==profile.stripe_account_id)
      return {...profile,seller_verified:false};
    const actualCountry=stripeCountry(seller.country);
    const storedCountry=stripeCountry(profile.stripe_account_country);
    const ownsAccount=seller.metadata?.profile_id===profile.id;
    const verified=ownsAccount&&sellerCountryCanList(actualCountry,storedCountry)&&sellerReady(seller);
    const newCountry=ownsAccount&&!storedCountry?actualCountry:null;
    const update=admin().from('marketplace_profiles').update({
      seller_verified:verified,
      ...(newCountry?{stripe_account_country:newCountry}:{}),
    }).eq('id',profile.id).eq('stripe_account_id',seller.id);
    const bounded=storedCountry?update.eq('stripe_account_country',storedCountry):update.is('stripe_account_country',null);
    const {data,error}=await bounded.select('id').maybeSingle();
    if (error) throw error;
    return {...profile,stripe_account_country:newCountry??storedCountry,seller_verified:Boolean(data)&&verified};
  } catch (error) {
    if(scope==='sandbox')console.error('Sandbox Seller Studio status sync failed',sandboxSellerReadDiagnostic(error));
    else console.error('Seller status sync failed',error);
    return {...profile,seller_verified:false};
  }
}
