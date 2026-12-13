import {z} from 'zod';
import {ordinaryBetaShipTo} from './ordinary-beta-shipping';
import {planOrdinaryLiveWinnerAttempt} from './soldkicks-ordinary-live-winner-guard';

const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const account = z.string().regex(/^acct_[A-Za-z0-9]{4,120}$/);
const round = z.object({roomId:uuid,roundId:uuid}).strict();
const common = {
  lane:z.literal('ordinary-express-beta-v1'),mode:z.literal('sandbox'),
  roomId:uuid,roundId:uuid,sellerId:uuid,sellerAccount:account,
  buyerId:uuid,winningBidId:uuid,shipping:ordinaryBetaShipTo,
  amountCents:z.number().int().min(500).max(1_000_000),feeCents:z.number().int().nonnegative(),
};
const proof = z.object({
  source:z.literal('ordinary-live-room-closed-award-v1'),
  winner:z.object({...common,state:z.literal('closed')}).strict(),
  claim:z.object({...common,state:z.literal('claimed'),holdReason:z.null(),claimId:uuid,providerIntentId:z.null()}).strict(),
}).strict();
export const ordinaryLiveClosedAwardRead='soldkicks_ordinary_live_sandbox_read_closed_award_v1' as const;

type Ports=Readonly<{
  readPrivate:(operation:typeof ordinaryLiveClosedAwardRead,args:{p_room:string;p_round:string})=>Promise<unknown>;
}>;

// Dormant composition contract; deliberately no runtime export or SQL grant
// calls this port. A private DB implementation must read the immutable award
// emitted by the canonical close operation, join and lock its exact ordinary
// claim, and recheck seller readiness, consent, shipping and holds in the same
// transaction. A "candidate_only" shipping lookup is not an award source.
// Do not implement by sorting bids here or by trusting winner data from a caller.
export function buildOrdinaryLiveClosedAwardReadPort({readPrivate}:Ports) {
  return async function readClosedAward(locator:unknown) {
    const r=round.safeParse(locator);
    if(!r.success)return null;
    try {
      const p=proof.safeParse(await readPrivate(ordinaryLiveClosedAwardRead,{
        p_room:r.data.roomId,p_round:r.data.roundId,
      }));
      if(!p.success)return null;
      const {winner,claim}=p.data;
      if(winner.roomId!==r.data.roomId||winner.roundId!==r.data.roundId)return null;
      // Cross-check the exact frozen tuple using the existing guard, but do
      // not expose its attempt key or claim-bearing data to any public caller.
      const checked=planOrdinaryLiveWinnerAttempt(winner,claim,{
        stage:'prepare',subjectId:winner.buyerId,mode:'sandbox',sellerAccount:winner.sellerAccount,
        amountCents:winner.amountCents,feeCents:winner.feeCents,shipping:winner.shipping,
      });
      if(!checked)return null;
      return {...p.data,state:'candidate_only' as const};
    } catch {
      return null;
    }
  };
}
