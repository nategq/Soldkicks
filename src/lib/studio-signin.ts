export const studioLandingPath='/auth/studio';
export const auctionSellerSetupPath='/sell/auction-onboarding';
export const auctionSellerIntentCookie='soldkicks_auction_seller_intent';

// Only the server's verified seller decision can choose the seller destination.
// This controls navigation, not dashboard, listing, or payment authorization.
export function studioDestination(access:unknown) {
  return access==='verified'?'/sell':'/profile';
}
