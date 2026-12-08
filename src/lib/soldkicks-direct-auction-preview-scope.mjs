// Server-only rehearsal scope: explicitly separate from both legacy Preview
// payments and the dormant production worker. Never return this to a browser.
const sandboxDb='https://uorfkmptxsgwdkezacyc.supabase.co';
const platformAccountId='acct_1UhOA1LgC2aFSiLC';
const sellerAccountId='acct_1Ujk8ALgC2nAxcaz';
const hostId='19ea7346-52ca-45c4-a575-f898fd04ed5d';
const buyerIds=Object.freeze(['52bb1f3f-4ef0-4a66-b61b-4d6bd25af9f6','deb90c8b-3014-4108-b941-81fa6ed8f476']);
const branch='soldkicks-dormant-auction-timer-settlement';
const protectedDeploy=/^soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/;
const scopes=new WeakSet();

export function readAuctionPreviewScope(env=process.env){
  const stripeKey=env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY;
  const hostname=env.VERCEL_URL;
  if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!==branch||
     !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')||!protectedDeploy.test(hostname??'')||
     env.NEXT_PUBLIC_SUPABASE_URL!==sandboxDb||env.STRIPE_MODE!=='test'||
     env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA!=='enabled'||
     !/^rk_test_[A-Za-z0-9]{16,}$/.test(stripeKey??'')||
     stripeKey===env.STRIPE_SECRET_KEY||stripeKey===env.STRIPE_LIVE_SECRET_KEY||
     env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'||
     env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'||
     env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE==='drain')return null;
  const value=Object.freeze({mode:'hosted-sandbox',origin:'https://'+hostname,platformAccountId,
    sellerAccountId,hostId,buyerIds,stripeKey});
  scopes.add(value);return value;
}
export const isAuctionPreviewScope=x=>scopes.has(x);
