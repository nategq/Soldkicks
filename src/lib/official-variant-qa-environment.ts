import {hasSoldKicksAdminAccess} from './soldkicks-admin-access.mjs';

// A disconnected, test-only route. Never resolve the general Checkout credentials.
type Environment=Readonly<Record<string,string|undefined>>;
const project='uorfkmptxsgwdkezacyc';
const account='acct_1UhOA1LgC2aFSiLC';
export const officialVariantQaFlow='soldkicks_official_variant_sandbox_v2';
export const legacyOfficialVariantQaFlow='soldkicks_official_variant_sandbox_v1';
export const isOfficialVariantQaBuyer=(email:string|null|undefined)=>/^qa-[a-z0-9-]+@soldkicks-sandbox\.invalid$/.test(email??'');
export const mayViewOfficialVariantQa=(env:Environment,email:string|null|undefined,confirmed:boolean)=>
  confirmed&&(isOfficialVariantQaBuyer(email)||hasSoldKicksAdminAccess({email,email_confirmed_at:'verified by caller'},env));

export function isOfficialVariantQaPreview(env:Environment,origin:string){
  return env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF==='soldkicks-smartscan-autoscan'&&
    env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')==='https://'+project+'.supabase.co'&&
    [env.VERCEL_URL,env.VERCEL_BRANCH_URL].some(host=>host&&
      /^soldkicks-[a-z0-9-]+\.vercel\.app$/.test(host)&&origin==='https://'+host);
}

export function officialVariantQaConnection(env:Environment,origin:string){
  if(!isOfficialVariantQaPreview(env,origin))return {state:'outside' as const};
  const problems:string[]=[];
  if(env.OFFICIAL_VARIANT_SANDBOX!=='enabled')problems.push('The variant QA feature is not enabled on this Preview.');
  if(env.STRIPE_MODE!=='test')problems.push('This deployment is not configured for Stripe test mode.');
  if(env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF!==project||!env.SUPABASE_SERVICE_ROLE_KEY?.startsWith('sb_secret_'))
    problems.push('The isolated database credentials are not configured for variant QA.');
  if(env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM!==account||
    !/^[rs]k_test_[A-Za-z0-9]{8,}$/.test(env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY?.trim()??''))
    problems.push('The dedicated SoldKicks Stripe Sandbox credentials are not configured.');
  return problems.length?{state:'blocked' as const,problems}:{state:'configured' as const};
}

export function isolatedOfficialVariantQa(env:Environment,origin:string){
  const stripeKey=env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY?.trim();
  if(!stripeKey||officialVariantQaConnection(env,origin).state!=='configured')return null;
  return {stripeKey,stripeAccount:account};
}
