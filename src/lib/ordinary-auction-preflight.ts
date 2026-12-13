import {ordinaryBetaShipTo, sameOrdinaryShipTo, type OrdinaryBetaShipTo} from './ordinary-beta-shipping';
import {ordinaryFeeCents, ordinarySellerReady} from './ordinary-buy-now-payments';
import {ordinaryAccountId, ordinaryTermsVersion} from './ordinary-buy-now-onboarding';

export const ordinaryAuctionReviewBranch='soldkicks/ordinary-auction-review';
const sandboxProject='https://uorfkmptxsgwdkezacyc.supabase.co';
const sandboxPlatform='acct_1UhOA1LgC2aFSiLC';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

type AuctionScope =
  | {lane:'ordinary_storefront'; listingType:'timed_auction'; roundId:null}
  | {lane:'ordinary_live_room'; listingType:'live_auction'; roundId:string};
type TrustedBidContext=Readonly<AuctionScope & {
  listingId:string; sellerId:string; buyerId:string; platformAccountId:string; expectedBidCents:number;
  binding:{user_id:string; stripe_account_id:string|null; ready:boolean; livemode:boolean; terms_version:string};
  sellerAccount:Parameters<typeof ordinarySellerReady>[0];
}>;
type BuyerInput=Readonly<{bidCents:number; consent:boolean; shipTo:unknown}>;

// Isolated policy rehearsal only. No route imports this helper.
export function ordinaryAuctionSandboxTargetEnabled(env:NodeJS.ProcessEnv){
  return env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF===ordinaryAuctionReviewBranch&&
    env.ORDINARY_AUCTION_PREFLIGHT==='1'&&env.STRIPE_MODE==='test'&&
    env.NEXT_PUBLIC_SUPABASE_URL===sandboxProject&&
    /^soldkicks-[a-z0-9-]+-extra-a4a9\.vercel\.app$/.test(env.VERCEL_URL??'');
}

// Payment-bearing policy retains the original exact test-key requirement.
// A strictly provider-disconnected listing writer can check only the target.
export function ordinaryAuctionPreflightEnabled(env:NodeJS.ProcessEnv){
  return ordinaryAuctionSandboxTargetEnabled(env)&&
    /^[rs]k_test_\w+$/.test(env.ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY??'');
}

// The mode, seller binding, expected bid and buyer identity must come from
// durable server records. A result cannot publish, place a bid, or charge.
export function ordinaryAuctionPreflight(env:NodeJS.ProcessEnv, context:TrustedBidContext, input:BuyerInput){
  if(!ordinaryAuctionPreflightEnabled(env))return null;
  const shipTo=ordinaryBetaShipTo.safeParse(input.shipTo);
  const {listingId,sellerId,buyerId,platformAccountId,binding,sellerAccount,expectedBidCents,lane,listingType,roundId}=context;
  const validScope=(lane==='ordinary_storefront'&&listingType==='timed_auction'&&roundId===null)||
    (lane==='ordinary_live_room'&&listingType==='live_auction'&&uuid.test(roundId??''));
  if(!validScope||!shipTo.success||input.consent!==true||!uuid.test(listingId)||!uuid.test(sellerId)||!uuid.test(buyerId)||
    buyerId===sellerId||platformAccountId!==sandboxPlatform||binding.user_id!==sellerId||
    binding.livemode!==false||binding.terms_version!==ordinaryTermsVersion||binding.ready!==true||
    !binding.stripe_account_id||!ordinaryAccountId.test(binding.stripe_account_id)||
    binding.stripe_account_id===platformAccountId||sellerAccount.id!==binding.stripe_account_id||
    !ordinarySellerReady(sellerAccount,sellerId,false)||!Number.isSafeInteger(expectedBidCents)||
    expectedBidCents<50||expectedBidCents>99_999_999||input.bidCents!==expectedBidCents)return null;
  return {lane,roundId,listingId,sellerId,buyerId,sellerAccountId:sellerAccount.id,livemode:false as const,
    bidCents:expectedBidCents,applicationFeeCents:ordinaryFeeCents(expectedBidCents),shipTo:shipTo.data};
}

type OrderEconomicsReadback = Readonly<{
  accountId:string; livemode:boolean; amountCents:number; applicationFeeCents:number;
  currency:string; shipping:unknown;
}>;

// Compare economics and destination only. Callers must separately verify the
// signed event, winning bid/intent IDs, payment state and replay protection.
export function ordinaryAuctionReadbackMatches(
  pinned:Readonly<{sellerAccountId:string;livemode:false;bidCents:number;applicationFeeCents:number;shipTo:OrdinaryBetaShipTo}>,
  readback:OrderEconomicsReadback,
){
  return readback.accountId===pinned.sellerAccountId&&readback.livemode===pinned.livemode&&
    readback.currency==='usd'&&readback.amountCents===pinned.bidCents&&
    readback.applicationFeeCents===pinned.applicationFeeCents&&sameOrdinaryShipTo(readback.shipping,pinned.shipTo);
}
