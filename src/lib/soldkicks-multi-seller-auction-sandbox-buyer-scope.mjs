// Test-only, server-issued authority. Never construct this frame from a request body.
const marks=new WeakSet();
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
export function issueMultiSellerSandboxBuyerScope({env,attestation,actorId,roomId,roundId}){
 const origin=env.NEXT_PUBLIC_APP_URL, host=env.VERCEL_URL;
 const key=env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY;
 const platform='acct_1UhOA1LgC2aFSiLC';
 if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='soldkicks-open-seller-auctions'||
    !/^[0-9a-f]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')||!/^soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/.test(host??'')||
    origin!=='https://'+host||env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM!==platform||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX!=='enabled'||env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER!=='rehearsal'||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS!=='rehearsal'||
    env.STRIPE_MODE!=='test'||env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'||
    env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'||env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE==='drain'||
    !/^(?:sk|rk)_test_[A-Za-z0-9]{16,}$/.test(key??'')||
    [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY].includes(key))return null;
 const a=attestation;
 if(a?.state!=='sandbox_browser_verified'||a.databaseRef!=='uorfkmptxsgwdkezacyc'||a.origin!==origin||
    a.platform!==platform||a.livemode!==false||a.role!=='buyer'||a.actorId!==actorId||
    a.roomId!==roomId||a.roundId!==roundId||![a.hostId,actorId,roomId,roundId].every(uuid)||a.hostId===actorId||
    !/^acct_[A-Za-z0-9]{4,120}$/.test(a.sellerAccount??'')||
    [platform,'acct_1UhWcfL3kS8Xmdg8','acct_1Uk6uMQ6vSdwFPCm'].includes(a.sellerAccount))return null;
 const scope=Object.freeze({origin,platformAccountId:platform,sellerAccountId:a.sellerAccount,hostId:a.hostId,
   roomId,roundId,buyerIds:Object.freeze([actorId])});
 marks.add(scope);
 return scope;
}
export const isMultiSellerSandboxBuyerScope=x=>marks.has(x);
