// Called only from server-owned composition with Vercel's system environment.
// No request hostname, public app URL, alias, or client value is authority.
export const multiSellerSandboxBranch='soldkicks-open-seller-auctions';
export const multiSellerSandboxDatabaseRef='uorfkmptxsgwdkezacyc';
export const multiSellerSandboxStripePlatform='acct_1UhOA1LgC2aFSiLC';
const hostPattern=/^soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/;

export function readMultiSellerSandboxGeneratedOrigin(env){
  const host=env?.VERCEL_URL;
  if(env?.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!==multiSellerSandboxBranch||
    !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')||
    typeof host!=='string'||!hostPattern.test(host)||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://'+multiSellerSandboxDatabaseRef+'.supabase.co'||
    env.STRIPE_MODE!=='test'||env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM!==multiSellerSandboxStripePlatform||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX!=='enabled'||
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'||env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'||
    env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE==='drain'||env.SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME==='approved'||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT==='drain'||env.SOLDKICKS_MULTI_SELLER_AUCTION_WINNER_AUTH==='enabled')return null;
  return 'https://'+host;
}
