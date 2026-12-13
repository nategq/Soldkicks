import {ordinaryBuyNowCapRehearsal,ordinaryBuyNowExistingPreviewCapsMisconfigured} from './ordinary-buy-now-cap-rehearsal';
import 'server-only';
import Stripe from 'stripe';
import {admin,RequestError,viewer,requireMarketplaceAccess} from './server';

import {ordinaryLiveRole,ordinaryOnboardingOnly,ordinaryWebhookSigningSecrets} from './ordinary-buy-now-live-gates';
import {ordinaryTermsVersion} from './ordinary-buy-now-onboarding';
export {ordinaryTermsVersion};
const liveProject='aloahvgxogdhyflipppr';
const sandboxProject='uorfkmptxsgwdkezacyc';

function settings(env:NodeJS.ProcessEnv,webhook:boolean) {
  if(ordinaryBuyNowExistingPreviewCapsMisconfigured(env))return null;
  const role=ordinaryLiveRole(env);
  const verifyOnly=webhook&&role==='verify';
  const live=role==='seller'||verifyOnly;
  const rehearsalBranch=ordinaryBuyNowCapRehearsal(env)||env.VERCEL_GIT_COMMIT_REF==='soldkicks/ordinary-production-review'||
    (env.VERCEL_GIT_COMMIT_REF==='soldkicks/ordinary-seller-tracking'&&
      env.ORDINARY_BUY_NOW_TRACKING_SANDBOX_REHEARSAL==='1');
  const sandbox=env.VERCEL_ENV==='preview'&&env.ORDINARY_BUY_NOW_ENABLED==='sandbox'&&rehearsalBranch;
  if(!live&&!sandbox)return null;
  const project=live?liveProject:sandboxProject;
  if(env.NEXT_PUBLIC_SUPABASE_URL!==`https://${project}.supabase.co`)return null;
  const key=live?env.STRIPE_LIVE_SECRET_KEY:env.ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY;
  const platformId=live?'acct_1UhWcfL3kS8Xmdg8':'acct_1UhOA1LgC2aFSiLC';
  const origin=live?'https://soldkicks.com':`https://${env.VERCEL_URL}`;
  if(!key||!(live?/^[rs]k_live_\w+$/:/^[rs]k_test_\w+$/).test(key)||
    (!live&&!/^https:\/\/soldkicks-[a-z0-9-]+-extra-a4a9\.vercel\.app$/.test(origin)))return null;
  return {key,platformId,origin,livemode:live,verifyOnly,onboardingOnly:ordinaryOnboardingOnly(env)};
}

export function ordinarySettings(env:NodeJS.ProcessEnv=process.env) {
  return settings(env,false);
}

export function ordinaryWebhookConfig(env:NodeJS.ProcessEnv=process.env) {
  const values=settings(env,true);
  const secrets=ordinaryWebhookSigningSecrets(env);
  if(!values||!secrets)throw new RequestError('Ordinary webhooks are unavailable.',404);
  return {...values,secrets,stripe:new Stripe(values.key,{timeout:12_000,maxNetworkRetries:1})};
}

// Verification acknowledges only when no ordinary LIVE payment or enrollment
// state exists yet. If enabled by mistake after release, fail with a retryable
// error rather than acknowledging an event that still needs processing.
export async function assertOrdinaryWebhookVerificationIsPreLaunch() {
  const store=admin();
  const [sellers,orders]=await Promise.all([
    store.from('ordinary_buy_now_sellers').select('user_id').eq('livemode',true).limit(1),
    store.from('ordinary_buy_now_orders').select('id').eq('livemode',true).limit(1),
  ]);
  if(sellers.error||orders.error||!sellers.data||!orders.data||sellers.data.length||orders.data.length)
    throw new RequestError('Ordinary live event needs reconciliation.',503);
}

export function ordinaryCarrierSettings(env:NodeJS.ProcessEnv=process.env) {
  const values=settings(env,true);
  if(!values)throw new RequestError('Ordinary carrier updates are unavailable.',404);
  const {origin,livemode,verifyOnly}=values;
  return {origin,livemode,verifyOnly};
}

export function ordinaryConfig() {
  const values=ordinarySettings();
  if(!values)throw new RequestError('Ordinary checkout is unavailable.',404);
  return {...values,stripe:new Stripe(values.key,{timeout:12_000,maxNetworkRetries:1})};
}

export async function ordinaryRuntime() {
  const values=ordinaryConfig();
  const platform=await values.stripe.accounts.retrieve(null);
  if(platform.id!==values.platformId||(!values.livemode&&'livemode' in platform&&platform.livemode===true))
    throw new RequestError('Ordinary checkout is not configured.',503);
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
  if(!config||config.onboardingOnly)return false;
  const {data,error}=await admin().from('ordinary_buy_now_sellers').select('user_id').eq('user_id',userId)
    .eq('livemode',config.livemode).eq('terms_version',ordinaryTermsVersion).eq('ready',true).maybeSingle();
  if(error)throw error;
  return Boolean(data);
}
