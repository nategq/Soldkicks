// This is a presentation contract, not a payment authorization. No runtime
// flag or legacy checkout readiness can lift this guard until a dedicated
// carrier-gated purchase lane is approved, implemented and rehearsed.
export const liveRoomBuyNowUnavailable='Checkout is not available for this item yet.';

export function projectLiveRoomMerch(merch){
  return {...merch,checkoutEnabled:false,checkoutStatus:'carrier_release_unverified'};
}
