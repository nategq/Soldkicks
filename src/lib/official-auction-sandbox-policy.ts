// Domain rules for an isolated Official auction Sandbox. These functions do
// not charge, reserve stock, publish listings, or allow live enrollment.
export const OFFICIAL_TIMED_SANDBOX_LIMIT_MS=24*60*60*1000;
export const OFFICIAL_LIVE_SANDBOX_LIMIT_MS=10*60*1000;
export const OFFICIAL_CAPTURE_BUFFER_MS=60*60*1000;
const MIN_CENTS=500;
const MAX_CENTS=1_000_000;
const validAmount=(n:number)=>Number.isSafeInteger(n)&&n>=MIN_CENTS&&n<=MAX_CENTS;
const isEpoch=(n:number)=>Number.isSafeInteger(n)&&n>=0;

export type OfficialSandboxRound={
  id:string;
  sellerId:string;
  mode:'timed'|'live';
  roomId?:string;
  startsAt:number;
  endsAt:number;
  openingCents:number;
  incrementCents:number;
  livemode:false;
};
type InventoryProof={
  isOfficial:boolean;
  sellerId:string;
  administratorId:string;
  reservedUnits:number;
  checkoutUnavailable:boolean;
  fulfillment:'soldkicks'|'approved-supplier'|'unapproved-supplier';
  separateDatabase:boolean;
};
type BrowserBid={
  bidderId:string;
  cents:number;
  authenticated:boolean;
  hasUsAddress:boolean;
  agreedToWinnerCharge:boolean;
  roomId?:string;
};
export type OfficialSandboxHold={
  intentId:string;
  roundId:string;
  bidderId:string;
  cents:number;
  currency:string;
  livemode:boolean;
  captureMethod:string;
  state:'requires_capture'|'canceled'|'succeeded'|'requires_action'|'requires_payment_method';
  captureBefore:number;
};

export function sandboxOfficialRoundEligible(round:OfficialSandboxRound,stock:InventoryProof){
  const duration=round.endsAt-round.startsAt;
  const limit=round.mode==='timed'?OFFICIAL_TIMED_SANDBOX_LIMIT_MS:OFFICIAL_LIVE_SANDBOX_LIMIT_MS;
  if(!round.id||!round.sellerId||round.livemode!==false||!stock.separateDatabase||!stock.isOfficial||
    stock.administratorId!==round.sellerId||stock.sellerId!==round.sellerId||stock.reservedUnits!==1||
    !stock.checkoutUnavailable||(stock.fulfillment!=='soldkicks'&&stock.fulfillment!=='approved-supplier')||
    !isEpoch(round.startsAt)||!isEpoch(round.endsAt)||duration<=0||duration>limit||
    !validAmount(round.openingCents)||!Number.isSafeInteger(round.incrementCents)||
    round.incrementCents<=0||round.incrementCents>MAX_CENTS)return false;
  return round.mode==='live'?Boolean(round.roomId):round.mode==='timed'&&!round.roomId;
}

export function sandboxOfficialBidEligible(round:OfficialSandboxRound,bid:BrowserBid,now:number,winner:OfficialSandboxHold|null,unreleased:readonly OfficialSandboxHold[]){
  if(round.livemode!==false||!isEpoch(now)||now<round.startsAt||now>=round.endsAt||
    !bid.authenticated||!bid.bidderId||bid.bidderId===round.sellerId||!bid.agreedToWinnerCharge||!bid.hasUsAddress||
    !validAmount(bid.cents)||bid.roomId!==round.roomId||
    !Number.isSafeInteger(round.incrementCents)||round.incrementCents<=0)return false;
  if(winner&&(winner.bidderId===bid.bidderId||!holdIsBound(round,winner)||
    winner.captureBefore<round.endsAt+OFFICIAL_CAPTURE_BUFFER_MS))return false;
  if(unreleased.some(hold=>hold.roundId===round.id&&hold.livemode===false&&hold.bidderId===bid.bidderId&&hold.state==='requires_capture'))return false;
  const expected=winner?winner.cents+round.incrementCents:round.openingCents;
  return bid.cents===expected;
}

function holdIsBound(round:OfficialSandboxRound,hold:OfficialSandboxHold){
  return round.livemode===false&&hold.livemode===false&&/^pi_[A-Za-z0-9]+$/.test(hold.intentId)&&
    hold.roundId===round.id&&hold.bidderId!==round.sellerId&&Boolean(hold.bidderId)&&validAmount(hold.cents)&&
    hold.currency==='usd'&&hold.captureMethod==='manual'&&hold.state==='requires_capture'&&isEpoch(hold.captureBefore);
}

export function sandboxOfficialHoldMatches(round:OfficialSandboxRound,bid:BrowserBid,hold:OfficialSandboxHold,now:number){
  return holdIsBound(round,hold)&&bid.authenticated&&bid.hasUsAddress&&bid.agreedToWinnerCharge&&bid.roomId===round.roomId&&
    hold.bidderId===bid.bidderId&&hold.cents===bid.cents&&
    isEpoch(now)&&now>=round.startsAt&&now<round.endsAt&&hold.captureBefore>=round.endsAt+OFFICIAL_CAPTURE_BUFFER_MS;
}

// Apply this only to server-read, provider-authenticated holds for the same
// round. The worker must claim this plan atomically before touching Stripe.
export function sandboxOfficialClosePlan(round:OfficialSandboxRound,now:number,winner:OfficialSandboxHold|null,holds:readonly OfficialSandboxHold[]){
  if(round.livemode!==false||!isEpoch(now)||now<round.endsAt)return null;
  const bound=holds.filter(hold=>holdIsBound(round,hold));
  const evidence=winner?bound.filter(hold=>hold.intentId===winner.intentId):[];
  const candidate=winner&&holdIsBound(round,winner)&&winner.captureBefore>=round.endsAt+OFFICIAL_CAPTURE_BUFFER_MS&&now<winner.captureBefore&&
    evidence.length>0&&evidence.every(hold=>hold.bidderId===winner.bidderId&&hold.cents===winner.cents&&hold.captureBefore===winner.captureBefore)
    ?winner:null;
  return {
    capture:candidate?{intentId:candidate.intentId,cents:candidate.cents}:null,
    release:[...new Set(bound.filter(hold=>hold.intentId!==candidate?.intentId).map(hold=>hold.intentId))],
  };
}
