// Dormant server store adapting only exact private service RPCs.
// A terminal write is a durable, exclusive handoff, not an actual public order
// or relist. No caller, provider transport, schedule or feature flag is enabled.
export function buildAuctionSettlementStore(serviceRpc){
  return {
    acquireDueRound:roundId=>serviceRpc('soldkicks_auction_acquire_due_round',{p_round:roundId}),
    readFrozenClaim:(roundId,claimKey)=>serviceRpc('soldkicks_auction_read_exact_claim',
      {p_round:roundId,p_claim:claimKey}),
    openProviderAttempt:(claim,lane,idempotencyKey)=>serviceRpc('soldkicks_auction_reserve_provider_lane',{
      p_round:claim.roundId,p_claim:claim.claimKey,p_lane:lane,p_key:idempotencyKey,
      p_intent:lane==='confirm'?claim.intentId:null}),
    bindIntent:(claim,intentId)=>serviceRpc('soldkicks_auction_bind_provider_intent',
      {p_round:claim.roundId,p_claim:claim.claimKey,p_intent:intentId}),
    commitVerifiedTerminal:({claim,eventId,intentId,action})=>serviceRpc('soldkicks_auction_queue_verified_terminal',
      {p_round:claim.roundId,p_claim:claim.claimKey,p_event:eventId,p_intent:intentId,p_action:action}),
  };
}
