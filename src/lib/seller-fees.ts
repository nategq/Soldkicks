export const SOLDKICKS_MARKETPLACE_FEE_BPS = 590;
export const STANDARD_US_CARD_ESTIMATE_BPS = 290;
export const STANDARD_US_CARD_ESTIMATE_FIXED_CENTS = 30;

export function quoteSellerFees(grossCents: number, official = false) {
  if (!Number.isSafeInteger(grossCents) || grossCents < 0 || grossCents > 99_999_999) {
    throw new Error('Invalid gross amount');
  }
  const roundBps = (bps: number) => Math.floor((grossCents * bps + 5_000) / 10_000);
  return {
    platformFeeCents: official ? 0 : roundBps(SOLDKICKS_MARKETPLACE_FEE_BPS),
    estimatedProcessingCents: grossCents === 0 ? 0
      : roundBps(STANDARD_US_CARD_ESTIMATE_BPS) + STANDARD_US_CARD_ESTIMATE_FIXED_CENTS,
  };
}
