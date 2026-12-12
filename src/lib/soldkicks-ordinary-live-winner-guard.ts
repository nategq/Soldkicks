import {createHash} from 'node:crypto';
import {ordinaryBetaShipTo, sameOrdinaryShipTo} from './ordinary-beta-shipping';
import {ordinaryFeeCents} from './ordinary-buy-now-payments';

type Stage = 'prepare'|'confirm';
type Scope = Readonly<{
  lane:'ordinary-express-beta-v1'; mode:'sandbox'|'live'; roomId:string; roundId:string;
  sellerId:string; sellerAccount:string; buyerId:string; amountCents:number; feeCents:number;
}>;
type ClosedWinner=Scope&Readonly<{state:'closed';winningBidId:string;shipping:unknown}>;
type Claim=Scope&Readonly<{
  state:'claimed'; holdReason:string|null; claimId:string; winningBidId:string; shipping:unknown; providerIntentId:string|null;
}>;
type AttemptRequest=Readonly<{
  stage:Stage; subjectId:string; mode:Scope['mode']; sellerAccount:string; amountCents:number;
  feeCents:number; shipping:unknown; intentId?:string;
}>;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const providerAccount=/^acct_[A-Za-z0-9]{4,120}$/;
const providerIntent=/^pi_[A-Za-z0-9]{4,120}$/;
const fields=['lane','mode','roomId','roundId','sellerId','sellerAccount','buyerId','amountCents','feeCents','winningBidId'] as const;

// Dormant policy. Closed result and acquired claim must be read server-side
// from the same authoritative round; never trust a client winner or ask a
// provider to write from this result alone. Shipping is a screened ship-to,
// not an attestation of postal deliverability or a release of payout funds.
export function planOrdinaryLiveWinnerAttempt(
  winner:ClosedWinner|null, claim:Claim|null, request:AttemptRequest,
){
  if(!winner||!claim||winner.state!=='closed'||claim.state!=='claimed'||claim.holdReason!==null||
    winner.lane!=='ordinary-express-beta-v1'||winner.mode!=='sandbox'||
    !['prepare','confirm'].includes(request.stage)||
    ![winner.roomId,winner.roundId,winner.sellerId,winner.buyerId,winner.winningBidId,claim.claimId].every(id=>uuid.test(id))||
    !providerAccount.test(winner.sellerAccount)||winner.sellerId===winner.buyerId||
    !Number.isSafeInteger(winner.amountCents)||winner.amountCents<500||winner.amountCents>1_000_000||
    winner.feeCents!==ordinaryFeeCents(winner.amountCents)||
    fields.some(key=>winner[key]!==claim[key])||request.subjectId!==winner.buyerId||
    request.mode!==winner.mode||request.sellerAccount!==winner.sellerAccount||
    request.amountCents!==winner.amountCents||request.feeCents!==winner.feeCents)return null;
  const ship=ordinaryBetaShipTo.safeParse(winner.shipping);
  if(!ship.success||!sameOrdinaryShipTo(claim.shipping,ship.data)||!sameOrdinaryShipTo(request.shipping,ship.data))return null;
  if(request.stage==='prepare'?
    claim.providerIntentId!==null||request.intentId!==undefined:
    !claim.providerIntentId||!providerIntent.test(claim.providerIntentId)||request.intentId!==claim.providerIntentId)return null;
  // Stage-distinct and stable over replays, even if someone later attempts
  // to supply a different intent. The DB must reserve this lane atomically.
  const digest=createHash('sha256').update(JSON.stringify([
    winner.mode,winner.roomId,winner.roundId,request.stage,
  ])).digest('hex');
  return {requestKey:'sk-ordinary-live-winner-v1-'+digest,stage:request.stage,
    shipping:ship.data,amountCents:winner.amountCents,feeCents:winner.feeCents,state:'candidate_only' as const};
}
