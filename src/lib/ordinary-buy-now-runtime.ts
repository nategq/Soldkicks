import 'server-only';
import Stripe from 'stripe';
import {admin,RequestError,viewer,requireMarketplaceAccess} from './server';

import {ordinaryTermsVersion} from './ordinary-buy-now-onboarding';
export {ordinaryTermsVersion};
const liveProject='aloahvgxogdhyflipppr';
const sandboxProject='uorfkmptxsgwdkezacyc';

export function ordinarySettings(env:NodeJS.ProcessEnv=process.env) {
  const live=env.VERCEL_ENV==='production'&&env.ORDINARY_BUY_NOW_ENABLED==='live';
  const sandbox=env.VERCEL_ENV==='preview'&&env.ORDINARY_BUY_NOW_ENABLED==='sandbox'&&
    env.VERCEL_GIT_COMMIT_REF==='soldkicks/ordinary-production-review';
  if(!live&&!sandbox)return null;
  const project=live?liveProject:sandboxProject;
  if(env.NEXT_PUBLIC_SUPABASE_URL!==`https://${project}.supabase.co`)return null;
  const key=live?env.STRIPE_LIVE_SECRET_KEY:env.ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY;
  const platformId=live?'acct_1UhWcfL3kS8Xmdg8':'acct_1UhOA1LgC2aFSiLC';
  const origin=live?'https://soldkicks.com':`https://${env.VERCEL_URL}`;
  if(!key||!(live?/^[rs]k_live_\w+$/:/^[rs]k_test_\w+$/).test(key)||
    (!live&&!/^https:\/\/soldkicks-[a-z0-9-]+-extra-a4a9\.vercel\.app$/.test(origin)))return null;
  return {key,platformId,origin,livemode:live};
}

export function ordinaryConfig() {
  const values=ordinarySettings();
  if(!values)throw new RequestError('Ordinary checkout is unavailable.',404);
  return {...values,stripe:new Stripe(values.key,{timeout:12_000,maxNetworkRetries:1})};
}

export async function ordinaryRuntime() {
  const values=ordinaryConfig();
  const platform=await values.stripe.accounts.retrieve(null);
  if(platform.id!==values.platformId)throw new RequestError('Ordinary checkout is not configured.',503);
  return values;
}

export async function ordinaryActor() {
  const user=await viewer();
  if(!user?.email_confirmed_at||user.is_anonymous)throw new RequestError('Sign in and verify your email.',403);
  await requireMarketplaceAccess(user.id,true);
  return user;
}

export async function ordinaryCanList(userId:string) {
  const config=ordinarySettings();
  if(!config)return false;
  const {data,error}=await admin().from('ordinary_buy_now_sellers').select('user_id').eq('user_id',userId)
    .eq('livemode',config.livemode).eq('terms_version',ordinaryTermsVersion).eq('ready',true).maybeSingle();
  if(error)throw error;
  return Boolean(data);
}
