import 'server-only';
import {ordinaryAuctionPreflight,ordinaryAuctionPreflightEnabled} from './ordinary-auction-preflight';
import {ordinaryBetaShipTo,sameOrdinaryShipTo} from './ordinary-beta-shipping';
import {ordinaryFeeCents} from './ordinary-buy-now-payments';
import {ordinaryTermsVersion} from './ordinary-buy-now-onboarding';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const cents=(n:number)=>Number.isSafeInteger(n)&&n>=500&&n<=1_000_000;
const time=(n:number)=>Number.isSafeInteger(n)&&n>0;
type Context=Parameters<typeof ordinaryAuctionPreflight>[1];
type BuyerInput=Parameters<typeof ordinaryAuctionPreflight>[2];
type AcceptedBid=Readonly<{
  id:string; listingId:string; sellerId:string; buyerId:string; amountCents:number; placedAtMs:number;
}>;
type Window={opensAtMs:number;closesAtMs:number};

// Require the exact bid and window from the locked server transaction. This
// result is evidence; storing it never authorizes a charge.
export function buildOrdinaryStorefrontConsent(env:NodeJS.ProcessEnv,context:Context,input:BuyerInput,
  bid:AcceptedBid,window:Readonly<Window>,now=Date.now()){
  const preflight=ordinaryAuctionPreflight(env,context,input);
  if(preflight?.lane!=='ordinary_storefront'||preflight.roundId!==null||!uuid.test(bid.id)||
    bid.listingId!==preflight.listingId||bid.sellerId!==preflight.sellerId||bid.buyerId!==preflight.buyerId||
    !cents(bid.amountCents)||bid.amountCents!==preflight.bidCents||
    ![window.opensAtMs,window.closesAtMs,bid.placedAtMs,now].every(time)||
    bid.placedAtMs<window.opensAtMs||bid.placedAtMs>=window.closesAtMs||bid.placedAtMs>now)return null;
  return {...preflight,lane:'ordinary_storefront' as const,roundId:null,bidId:bid.id,
    placedAtMs:bid.placedAtMs,opensAtMs:window.opensAtMs,closesAtMs:window.closesAtMs,termsVersion:ordinaryTermsVersion};
}
export type OrdinaryStorefrontConsent=NonNullable<ReturnType<typeof buildOrdinaryStorefrontConsent>>;

type FinalAward=Readonly<{
  lane:'ordinary_storefront'; listingType:'timed_auction'; listingId:string;
  winnerBidId:string; sellerId:string; buyerId:string; amountCents:number;
  opensAtMs:number; closesAtMs:number; finalizedAtMs:number;
  state:'finalized'; holdReason:string|null;
}>;

// A future writer must lock the order and compare immutable fields under the
// single listing key. A changed winner is a conflict, not a second attempt.
export function buildOrdinaryStorefrontWinnerRequest(env:NodeJS.ProcessEnv,award:FinalAward,
  consent:OrdinaryStorefrontConsent,fresh:Context,expectedShipTo:unknown,now=Date.now()){
  if(!ordinaryAuctionPreflightEnabled(env)||award.state!=='finalized'||award.holdReason!==null||
    award.lane!=='ordinary_storefront'||award.listingType!=='timed_auction'||
    consent.lane!=='ordinary_storefront'||consent.roundId!==null||consent.livemode!==false||
    consent.termsVersion!==ordinaryTermsVersion||!uuid.test(award.winnerBidId)||award.winnerBidId!==consent.bidId||
    award.listingId!==consent.listingId||award.sellerId!==consent.sellerId||award.buyerId!==consent.buyerId||
    ![award.opensAtMs,award.closesAtMs,award.finalizedAtMs,consent.placedAtMs,now].every(time)||
    award.opensAtMs!==consent.opensAtMs||award.closesAtMs!==consent.closesAtMs||
    consent.placedAtMs<award.opensAtMs||consent.placedAtMs>=award.closesAtMs||
    award.finalizedAtMs<award.closesAtMs||award.finalizedAtMs>now||
    !cents(award.amountCents)||award.amountCents!==consent.bidCents||
    ordinaryFeeCents(award.amountCents)!==consent.applicationFeeCents||
    !sameOrdinaryShipTo(expectedShipTo,consent.shipTo))return null;
  const verified=ordinaryAuctionPreflight(env,fresh,{bidCents:award.amountCents,consent:true,shipTo:consent.shipTo});
  const shipping=ordinaryBetaShipTo.safeParse(consent.shipTo);
  if(verified?.lane!=='ordinary_storefront'||verified.roundId!==null||
    verified.listingId!==award.listingId||verified.sellerId!==award.sellerId||verified.buyerId!==award.buyerId||
    verified.sellerAccountId!==consent.sellerAccountId||!shipping.success)return null;
  return {
    requestKey:'ordinary-storefront-winner-v1:'+award.listingId,
    listingId:award.listingId,winnerBidId:award.winnerBidId,sellerId:award.sellerId,buyerId:award.buyerId,
    sellerAccountId:verified.sellerAccountId,bidCents:award.amountCents,applicationFeeCents:consent.applicationFeeCents,
    currency:'usd' as const,shipTo:shipping.data,livemode:false as const,state:'candidate_only' as const,
  };
}
