type Capabilities = {charges_enabled?: boolean | null; payouts_enabled?: boolean | null};

// Stripe supplies only changed fields in previous_attributes. Recover the old
// state without mistaking an unrelated account update for new onboarding.
export function enteredLiveSellerReady(
  livemode: boolean,
  current: Capabilities,
  previous?: Capabilities,
) {
  if (!livemode || current.charges_enabled !== true || current.payouts_enabled !== true) return false;
  return previous?.charges_enabled === false || previous?.payouts_enabled === false;
}

export function sellerReadyEmailCanRetry(startedAt: string, now: number) {
  const age = now - Date.parse(startedAt);
  // Resend keeps keys for 24 hours. Leave time for in-flight requests and skew,
  // and never re-send once an earlier ambiguous attempt falls outside the window.
  return Number.isFinite(age) && age >= -60_000 && age < 20 * 60 * 60 * 1000;
}
