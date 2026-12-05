// Never select an arbitrary Supabase project, Stripe account or deployment.
const project='uorfkmptxsgwdkezacyc';
const account='acct_1UhOA1LgC2aFSiLC';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const isSyntheticAuctionIdentity=(email:string|null|undefined)=>/^qa-[a-z0-9-]+@soldkicks-sandbox\.invalid$/.test(email??'');
export function isolatedOfficialAuctionSandbox(env:Readonly<Record<string,string|undefined>>,origin:string){
  const stripeKey=env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY?.trim();
  const listingIds=[...new Set((env.OFFICIAL_AUCTION_SANDBOX_LISTING_IDS??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean))];
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='soldkicks-smartscan-autoscan'||
    env.OFFICIAL_AUCTION_SANDBOX!=='enabled'||env.STRIPE_MODE!=='test'||
    env.OFFICIAL_AUCTION_SANDBOX_SCHEMA_VERIFIED!=='verified-20261204211000'||
    env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF!==project||
    env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')!=='https://'+project+'.supabase.co'||
    !env.SUPABASE_SERVICE_ROLE_KEY?.startsWith('sb_secret_')||
    env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM!==account||
    !stripeKey||!/^[rs]k_test_[A-Za-z0-9]{8,}$/.test(stripeKey)||
    listingIds.length<1||listingIds.length>20||listingIds.some(id=>!uuid.test(id))||
    ![env.VERCEL_URL,env.VERCEL_BRANCH_URL].some(host=>host&&
      /^soldkicks-[a-z0-9-]+\.vercel\.app$/.test(host)&&origin==='https://'+host))return null;
  return {stripeKey,stripeAccount:account,listingIds};
}
