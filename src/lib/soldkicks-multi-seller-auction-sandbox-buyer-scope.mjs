// Test-only, server-issued authority. Never construct this frame from a request body.
import {multiSellerSandboxDatabaseRef,multiSellerSandboxStripePlatform as platform,
  readMultiSellerSandboxGeneratedOrigin} from './soldkicks-multi-seller-auction-sandbox-origin.mjs';
const marks=new WeakSet();
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
export function issueMultiSellerSandboxBuyerScope({env,attestation,actorId,roomId,roundId}){
 const origin=readMultiSellerSandboxGeneratedOrigin(env);
 const key=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY;
 if(!origin||env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER!=='rehearsal'||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS!=='rehearsal'||
    !/^(?:sk|rk)_test_[A-Za-z0-9]{16,}$/.test(key??'')||
    [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY].includes(key))return null;
 const a=attestation;
 if(a?.state!=='sandbox_browser_verified'||a.databaseRef!==multiSellerSandboxDatabaseRef||a.origin!==origin||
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
