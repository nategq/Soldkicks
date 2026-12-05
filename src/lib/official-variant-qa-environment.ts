// A disconnected, test-only route. Never resolve the general Checkout credentials.
const project='uorfkmptxsgwdkezacyc';
const account='acct_1UhOA1LgC2aFSiLC';
export const officialVariantQaFlow='soldkicks_official_variant_sandbox_v2';
export const isOfficialVariantQaBuyer=(email:string|null|undefined)=>/^qa-[a-z0-9-]+@soldkicks-sandbox\.invalid$/.test(email??'');
export function isolatedOfficialVariantQa(env:Readonly<Record<string,string|undefined>>,origin:string){
  const stripeKey=env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY?.trim();
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='soldkicks-smartscan-autoscan'||
    env.OFFICIAL_VARIANT_SANDBOX!=='enabled'||env.STRIPE_MODE!=='test'||
    env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF!==project||
    env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')!=='https://'+project+'.supabase.co'||
    !env.SUPABASE_SERVICE_ROLE_KEY?.startsWith('sb_secret_')||
    env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM!==account||
    !stripeKey||!/^[rs]k_test_[A-Za-z0-9]{8,}$/.test(stripeKey)||
    ![env.VERCEL_URL,env.VERCEL_BRANCH_URL].some(host=>host&&
      /^soldkicks-[a-z0-9-]+\.vercel\.app$/.test(host)&&origin==='https://'+host))return null;
  return {stripeKey,stripeAccount:account};
}
