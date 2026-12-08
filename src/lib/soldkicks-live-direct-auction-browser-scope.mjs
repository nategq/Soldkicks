const hostId='f15640dd-29a2-41d7-b095-53af68694072';
const merchantProfileId='9ed2292f-23c8-45e7-befd-1af15b9d43f6';
const sellerAccountId='acct_1Uk6uMQ6vSdwFPCm';
const platformAccountId='acct_1UhWcfL3kS8Xmdg8';
const origin='https://soldkicks.com';
const scopes=new WeakSet();

export function readLiveAuctionIdentityFence(env=process.env){
  if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_APP_URL!==origin||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co'||
    env.SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE!==merchantProfileId||
    env.SOLDKICKS_DIRECT_AUCTION_BROADCAST_HOST_PROFILE!==hostId||
    env.SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT!==sellerAccountId)return null;
  return {origin,hostId,merchantProfileId,sellerAccountId,platformAccountId};
}

export function readLiveAuctionBrowserScope(env=process.env){
  const identity=readLiveAuctionIdentityFence(env);
  const key=env.SOLDKICKS_DIRECT_AUCTION_BUYER_STRIPE_KEY;
  if(!identity||env.STRIPE_MODE!=='test'||
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY!=='approved'||env.SOLDKICKS_DIRECT_AUCTION_BROWSER_MODE!=='pilot'||
    env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE!=='live'||env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE!=='drain'||
    !/^rk_live_[A-Za-z0-9]{16,}$/.test(key??'')||
    [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY,
      env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_KEY,env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY,
      env.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY].includes(key))return null;
  const scope=Object.freeze({...identity,mode:'production-private-live',stripeKey:key});
  scopes.add(scope);return scope;
}
export const isLiveAuctionBrowserScope=x=>scopes.has(x);
