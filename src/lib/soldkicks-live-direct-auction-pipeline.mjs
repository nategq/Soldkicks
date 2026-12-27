import {isMultiSellerSandboxBuyerScope} from './soldkicks-multi-seller-auction-sandbox-buyer-scope.mjs';
// Dormant server orchestration. No routes, Stripe SDK, live flag or callers.
// Service RPCs are supplied by the server; authentication and provider proof
// are themselves mandatory ports, never data read from a buyer request.
import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';
import {processDueAuctionRound} from './soldkicks-live-direct-auction-timer-worker.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const valid=(x,r)=>typeof x==='string'&&r.test(x);
const key=x=>valid(x,uuid);
const status=state=>({state});
function exactTime(room,roomId,roundId){
  if(room?.roomId!==roomId||room?.roundId!==roundId)return null;
  const now=Date.parse(room.serverNow),start=Date.parse(room.openedAt),end=Date.parse(room.closesAt);
  return [now,start,end].every(Number.isFinite)&&start<end?{now,start,end}:null;
}
const roomParams=(roomId,roundId)=>({p_room:roomId,p_round:roundId});
const allowedBidOutcomes=new Set(['accepted','unavailable','verification_required','not_a_raise','conflict']);
const readRoom='soldkicks_auction_read_exact_room_round';

export async function placeCanonicalAuctionBid({roomId,roundId,bidId,amountCents},deps){
  const {serviceRpc,loadVerifiedViewer,loadBuyerConsent}=deps;
  const scope=deps.previewScope;
  const multi=isMultiSellerSandboxBuyerScope(scope);
  const hostedSandbox=isAuctionPreviewScope(scope)||multi;
  if(scope!==undefined&&!hostedSandbox||multi&&(scope.roomId!==roomId||scope.roundId!==roundId))return status('unavailable');
  if(![roomId,roundId,bidId].every(key)||!Number.isInteger(amountCents)||amountCents<50||amountCents>1000000)
    return status('invalid_bid');
  try{
    const actor=await loadVerifiedViewer();
    if(!key(actor?.id)||actor.emailVerified!==true)return status('sign_in_required');
    if(hostedSandbox&&!scope.buyerIds.includes(actor.id))return status('unavailable');
    const retry=await serviceRpc('soldkicks_auction_read_bid_retry',
      {...roomParams(roomId,roundId),p_buyer:actor.id,p_bid:bidId});
    if(retry?.bidId===bidId)return retry.amountCents===amountCents
      ?{state:'accepted',bidId,amountCents}:status('conflict');
    const room=await serviceRpc(readRoom,roomParams(roomId,roundId));
    const time=exactTime(room,roomId,roundId);
    if(!time||room.state!=='open'||time.now<time.start||time.now>=time.end||actor.id===room.sellerId||
       (hostedSandbox&&(room.sellerId!==scope.hostId||room.sellerAccount!==scope.sellerAccountId)))
      return status('unavailable');
    if(!Number.isInteger(room.nextCents)||amountCents<room.nextCents)return status('not_a_raise');
    const c=await loadBuyerConsent({roundId,buyerId:actor.id,sellerAccount:room.sellerAccount});
    if(c?.roundId!==roundId||c?.buyerId!==actor.id||c?.sellerAccount!==room.sellerAccount||
       c?.acceptedPaymentTerms!==true||!key(c?.consentId)||!valid(c?.customerId,/^cus_[A-Za-z0-9]{4,120}$/)||
       !valid(c?.paymentMethodId,/^pm_[A-Za-z0-9]{4,120}$/))return status('verification_required');
    // Setup-only bidding: verified account + saved payment method + shipping/
    // consent (validated above via loadBuyerConsent) are sufficient. No entry
    // reservation and no authorization hold are created for any bidder; only
    // the winner is charged, by the existing settlement path. The database
    // write_verified_bid must accept this setup-only entry (ready
    // buyer_setup_consent + shipping) without released-entry proof; see
    // supabase/release-candidates/soldkicks-live-direct-auction-setup-only-bidding.sql
    // (review-only candidate, gates stay closed until it is applied).
    const bid=await serviceRpc('soldkicks_auction_write_verified_bid',
      {p_round:roundId,p_buyer:actor.id,p_bid:bidId,p_amount:amountCents});
    if(!allowedBidOutcomes.has(bid?.outcome))return status('review');
    return bid.outcome==='accepted'&&bid.bidId===bidId&&bid.amountCents===amountCents
      ?{state:'accepted',bidId,amountCents}:status(bid.outcome==='accepted'?'review':bid.outcome);
  }catch{return status('review');}
}

// This is the timer handoff for a trusted server caller, not a public route.
// It is never allowed to infer a different current/replacement round for a
// stale tick. The existing database claim independently locks its own clock.
export async function processMappedAuctionTick({roomId,roundId},{serviceRpc,settlementStore,provider,expectedLivemode=true}){
  if(!key(roomId)||!key(roundId))return status('invalid_round');
  try{
    const room=await serviceRpc(readRoom,roomParams(roomId,roundId));
    const time=exactTime(room,roomId,roundId);
    if(!time||!['open','claimed'].includes(room.state))return status('unavailable');
    if(time.now<time.end)return status('not_due');
    const store={
      acquireDueRound:id=>serviceRpc('soldkicks_auction_acquire_mapped_round',roomParams(roomId,id)),
      readFrozenClaim:(id,claimKey)=>serviceRpc('soldkicks_auction_read_exact_claim',{p_round:id,p_claim:claimKey}),
      openProviderAttempt:(...a)=>settlementStore.openProviderAttempt(...a),
      bindIntent:(...a)=>settlementStore.bindIntent(...a),
    };
    return await processDueAuctionRound(roundId,{store,provider,expectedLivemode});
  }catch{return status('provider_or_store_pending');}
}
