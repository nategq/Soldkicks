import {directSandboxEnabled} from './seller-direct-sandbox.mjs';
import {planAuctionBidAuthorization,planAuctionWinnerCapture,reconcileAuctionCapture,isMatchedUncapturedAuctionIntent} from './seller-direct-auction-sandbox.mjs';

const pending={state:'reconcile',award:false};
function matchesOpenIntent(plan,intent) {
  const p=plan.params;
  return intent?.livemode===false && /^pi_[A-Za-z0-9_]{4,120}$/.test(intent.id??'') &&
    intent.amount===p.amount && intent.currency===p.currency &&
    intent.capture_method===p.capture_method && intent.customer===p.customer &&
    intent.application_fee_amount===p.application_fee_amount &&
    intent.transfer_data==null && intent.on_behalf_of==null && intent.transfer_group==null &&
    Object.entries(p.metadata).every(([k,v])=>intent.metadata?.[k]===v);
}

/**
 * Repository contract (every mutation is transactional/idempotent):
 * - reserve locks room + round, binds authenticated buyer and immutable bid.
 * - bindIntent records the created, unconfirmed ID before bank authorization.
 * - finalizeAuthorization uses one transaction to check current room/round,
 *   buyer, min increment and inventory, then accepts only an exact full hold;
 *   enqueue denied or superseded holds durably in that same transaction.
 *   A timeout/exception after commit is an unknown result: never cancel inline.
 * - claimWinner locks a closed round and grants a fenced lease for only its
 *   persisted accepted winning hold. Retries recover the same intent and key.
 * - reconcileWinner CASes the lease and settled intent; only one paid award.
 *
 * Provider must scope all calls to options.stripeAccount. An authenticated
 * webhook adapter verifies event signature before accepting reconciliation.
 */
export async function submitFundedAuctionBid({bid,account,paymentMethod,env,repo,provider}) {
  const plan=planAuctionBidAuthorization({bid,account,paymentMethod,env});
  const reserved=await repo.reserve(bid);
  if (reserved?.state!=='reserved') return {state:'not_accepted',award:false};
  const scoped={stripeAccount:plan.options.stripeAccount};
  try {
    // Create an unconfirmed intent so a failed bind can't leave a bank hold.
    const created=await provider.create(plan.params,plan.options);
    if (!matchesOpenIntent(plan,created) || !['requires_payment_method','requires_confirmation'].includes(created.status) ||
        created.amount_received!==0 || created.amount_capturable!==0) return pending;
    const bound=await repo.bindIntent(bid.id,created.id);
    if (bound!==true) return pending;
    let authorized;
    try {
      authorized=await provider.confirm(created.id,{payment_method:paymentMethod.id},{
        ...scoped,idempotencyKey:'sk-auction-confirm-'+bid.id,
      });
    } catch(error) {
      if(error?.code!=='card_declined')return pending;
      // A provider decline is definitive only when a fresh seller-scoped read
      // confirms our own bound intent has no hold or captured funds.
      const declined=await provider.retrieve(created.id,scoped);
      if(declined?.status!=='requires_payment_method'||declined.amount_capturable!==0||
          !isMatchedUncapturedAuctionIntent({bid:{...bid,intentId:created.id},intent:declined,env}))return pending;
      const resolved=await repo.finalizeAuthorization({bidId:bid.id,intentId:created.id,authorized:false,authorizedCents:0});
      return resolved?.state==='release_queued'?{state:'not_accepted',award:false}:pending;
    }
    let exact=false;
    try {
      planAuctionWinnerCapture({bid:{...bid,intentId:created.id},account,intent:authorized,lockedWinnerBidId:bid.id,env});
      exact=true;
    } catch { /* Nonqualifying holds must not enter the leaderboard. */ }
    if (!matchesOpenIntent(plan,authorized) || authorized.id!==created.id) return pending;
    const resolved=await repo.finalizeAuthorization({bidId:bid.id,intentId:created.id,authorized:exact,
      authorizedCents:exact?authorized.amount_capturable:0});
    if (resolved?.state==='accepted' && exact) return {state:'accepted',award:false};
    if (resolved?.state==='release_queued') return {state:'not_accepted',award:false};
    return pending;
  } catch {
    // Declines, transport loss and unknown RPC commit all remain in the durable
    // attempt ledger for a fresh seller-scoped read. Don't drop or cancel here.
    return pending;
  }
}

export async function captureFundedAuctionWinner({roundId,account,env,repo,provider}) {
  if (!directSandboxEnabled(env) || env.SOLDKICKS_DIRECT_AUCTION_SANDBOX!=='enabled' ||
      account?.id!==env.SOLDKICKS_CONNECT_SANDBOX_SELLER) return pending;
  const claim=await repo.claimWinner(roundId);
  if (!claim?.bid || !claim.lease) return pending;
  const {bid,lease,lockedWinnerBidId}=claim;
  if (lockedWinnerBidId!==bid.id || bid.auctionId!==roundId || bid.sellerAccountId!==account.id ||
      bid.livemode!==false || bid.isOfficial!==false || !/^pi_[A-Za-z0-9_]{4,120}$/.test(bid.intentId??'')) return pending;
  try {
    const options={stripeAccount:bid.sellerAccountId};
    const current=await provider.retrieve(bid.intentId,options);
    // Never retry a capture after the provider already reports it paid. Signed
    // webhook/reconciliation handles exact matched paid/canceled transitions.
    // An expired/canceled authorization might have delivered its webhook before
    // this round acquired a capture lease. A fresh authoritative, exact-match
    // no-charge terminal read can safely unlock restart, but never award.
    if(current?.status==='canceled'&&current.amount_capturable===0&&
        isMatchedUncapturedAuctionIntent({bid,intent:current,env})){
      const failed=await repo.reconcileWinner({bidId:bid.id,intentId:bid.intentId,lease,status:'failed'});
      return failed===true||failed==='duplicate'?{state:'failed',award:false,sellerAction:'offer_restart_or_relist'}:pending;
    }
    if (current?.status!=='requires_capture') return pending;
    const plan=planAuctionWinnerCapture({bid,account,intent:current,lockedWinnerBidId,env});
    // Do not award from the synchronous response, even if it says succeeded.
    await provider.capture(plan.intentId,plan.params,plan.options);
    await repo.recordCaptureSubmitted({bidId:bid.id,intentId:plan.intentId,lease});
  } catch { /* Keep the fenced record for reconciliation; no second charge. */ }
  return pending;
}

export async function settleFundedAuctionWinner({claim,verifiedEvent,intent,env,repo}) {
  if (!claim?.bid || !claim.lease) return pending;
  const result=reconcileAuctionCapture({bid:claim.bid,event:verifiedEvent,intent,
    lockedWinnerBidId:claim.lockedWinnerBidId,env});
  if (result.status==='reconcile') return pending;
  const committed=await repo.reconcileWinner({bidId:claim.bid.id,intentId:claim.bid.intentId,
    lease:claim.lease,status:result.status});
  if(committed==='duplicate')return {state:'duplicate',award:false};
  return committed===true?{...result,state:result.status}:pending;
}
