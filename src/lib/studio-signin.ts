export const studioLandingPath='/auth/studio';

// Only the server's verified seller decision can choose the seller destination.
// This controls navigation, not dashboard, listing, or payment authorization.
export function studioDestination(access:unknown) {
  return access==='verified'?'/sell':'/profile';
}
