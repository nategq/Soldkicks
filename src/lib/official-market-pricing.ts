export type OfficialMarketCosts = Readonly<{
  itemAskCents: number;
  sourcingFeesCents: number;
  shippingCents: number;
  sourcingTaxCents: number;
}>;

function cents(value: number): bigint {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Expected a non-negative amount in USD cents.');
  return BigInt(value);
}

function safeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('Amount exceeds the safe USD cents range.');
  return Number(value);
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

// Whole-dollar result of ceil(max(cost * 1.25, (cost + 35.30) / 0.971)).
export function officialMarketPriceCents(deliveredCostCents: number): number {
  const cost = cents(deliveredCostCents);
  const markupDollars = ceilDiv(cost, 80n);
  const floorDollars = ceilDiv((cost + 3_530n) * 10n, 971n);
  return safeNumber((markupDollars > floorDollars ? markupDollars : floorDollars) * 100n);
}

// Modeled contribution before returns, buyer tax processing, and other expenses.
export function estimateOfficialMarketPrice(costs: OfficialMarketCosts) {
  const itemAsk = cents(costs.itemAskCents);
  if (itemAsk === 0n) throw new RangeError('A positive item ask is required.');
  const delivered = itemAsk + cents(costs.sourcingFeesCents) + cents(costs.shippingCents) + cents(costs.sourcingTaxCents);
  const deliveredCostCents = safeNumber(delivered);
  const priceCents = officialMarketPriceCents(deliveredCostCents);
  const stripeFee = (BigInt(priceCents) * 29n + 500n) / 1_000n + 30n;
  return {deliveredCostCents,priceCents,estimatedStripeFeeCents:safeNumber(stripeFee),
    estimatedContributionCents:safeNumber(BigInt(priceCents)-delivered-stripeFee)};
}
