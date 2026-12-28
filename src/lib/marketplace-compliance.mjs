// Marketplace compliance counters (planning/policy only, gate-closed).
//
// Pure functions encoding the thresholds verified 2026-12-27 in
// workspace sole-proprietor research (FTC INFORM Consumers Act guidance,
// NY Tax Dept marketplace-provider / ST-150 / footwear rules, IRS 1099-K
// FAQs, Stripe Connect 1099 responsibility by account type). This module
// collects nothing, files nothing, opens no gate, and enables no payment:
// it only computes, from caller-supplied aggregates, when duties WOULD
// trigger so counters/triggers can be wired before launch. Not legal or
// tax advice; counsel/CPA confirmation is required before first sale.
//
// Money is integer cents everywhere. Dates are ISO strings / epoch ms.

export const complianceCountersGate = 'SOLDKICKS_COMPLIANCE_COUNTERS_ENABLED';

/** Default-closed: counters run only when explicitly enabled. */
export function complianceCountersEnabled(env = {}) {
  return env[complianceCountersGate] === 'enabled';
}

const DAY_MS = 86_400_000;
const cents = (v) => Number.isSafeInteger(v) && v >= 0;
const time = (v) => {
  const t = typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(t) ? t : null;
};
const iso = (t) => new Date(t).toISOString();

// --- INFORM Consumers Act (15 U.S.C. 45f) ---------------------------------
// High-volume third-party seller: in any continuous 12-month period during
// the past 24 months, 200+ separate sales of new/unused consumer products
// AND $5,000+ gross revenues, counting only sales through this marketplace
// for which the marketplace processed payment. Duties then: collect bank /
// contact / tax-ID info within 10 days, verify, annual certification,
// suspend non-compliant sellers, suspicious-activity reporting. Disclosure
// of seller identity at $20,000+ annual gross revenues on the platform.
export const informThresholds = Object.freeze({
  salesCount: 200,
  grossCents: 500_000,
  disclosureGrossCents: 2_000_000,
  collectWithinDays: 10,
  windowMonths: 12,
  lookbackMonths: 24,
});

/**
 * @param {{sales?: Array<{soldAt:string|number, grossCents:number,
 *   condition?:string, paymentProcessedByMarketplace?:boolean}>,
 *   now?: string|number}} input
 */
export function evaluateInformSeller({ sales = [], now = Date.now() } = {}) {
  const nowMs = time(now);
  if (nowMs === null || !Array.isArray(sales)) throw new Error('Invalid INFORM evaluation input');
  const lookbackStart = nowMs - informThresholds.lookbackMonths * 30.4375 * DAY_MS;
  const eligible = sales
    .filter((s) => s && cents(s.grossCents)
      && ['new', 'unused', 'new/unused'].includes(String(s.condition ?? '').toLowerCase())
      && s.paymentProcessedByMarketplace === true)
    .map((s) => ({ t: time(s.soldAt), grossCents: s.grossCents }))
    .filter((s) => s.t !== null && s.t >= lookbackStart && s.t <= nowMs)
    .sort((a, b) => a.t - b.t);

  // Sliding continuous-12-month window (365 days) maximizing qualification:
  // track the best window by (qualifies, count, gross).
  const windowMs = 365 * DAY_MS;
  let best = { count: 0, grossCents: 0, windowStart: null, windowEnd: null };
  let left = 0; let gross = 0;
  for (let right = 0; right < eligible.length; right += 1) {
    gross += eligible[right].grossCents;
    while (eligible[right].t - eligible[left].t > windowMs) {
      gross -= eligible[left].grossCents; left += 1;
    }
    const count = right - left + 1;
    const qualifies = count >= informThresholds.salesCount && gross >= informThresholds.grossCents;
    const bestQualifies = best.count >= informThresholds.salesCount
      && best.grossCents >= informThresholds.grossCents;
    if ((qualifies && !bestQualifies) || (qualifies === bestQualifies
      && (count > best.count || (count === best.count && gross > best.grossCents)))) {
      best = { count, grossCents: gross, windowStart: eligible[left].t, windowEnd: eligible[right].t };
    }
  }

  const highVolume = best.count >= informThresholds.salesCount
    && best.grossCents >= informThresholds.grossCents;
  // Annual gross for disclosure: best continuous-12-month gross (any count).
  let annualGrossCents = 0; left = 0; gross = 0;
  for (let right = 0; right < eligible.length; right += 1) {
    gross += eligible[right].grossCents;
    while (eligible[right].t - eligible[left].t > windowMs) {
      gross -= eligible[left].grossCents; left += 1;
    }
    annualGrossCents = Math.max(annualGrossCents, gross);
  }

  return {
    highVolume,
    bestWindow: {
      salesCount: best.count,
      grossCents: best.grossCents,
      windowStart: best.windowStart === null ? null : iso(best.windowStart),
      windowEnd: best.windowEnd === null ? null : iso(best.windowEnd),
    },
    salesRemaining: Math.max(0, informThresholds.salesCount - best.count),
    grossRemainingCents: Math.max(0, informThresholds.grossCents - best.grossCents),
    disclosureRequired: highVolume
      && annualGrossCents >= informThresholds.disclosureGrossCents,
    annualGrossCents,
    // Clock starts when the seller first qualified; caller persists that
    // date. Here we expose the deadline relative to the qualifying window
    // end as the earliest defensible trigger date.
    collectBy: highVolume
      ? iso(best.windowEnd + informThresholds.collectWithinDays * DAY_MS) : null,
  };
}

// --- NY marketplace facilitator / Certificate of Authority -----------------
// NY-located marketplace provider must register and collect/remit on
// facilitated taxable sales delivered in NY regardless of seller location.
// The $500,000 + >100-sales (previous 4 sales-tax quarters) threshold
// applies only with no NY physical presence. Presence facts are an owner
// input; never assume them.
export function nyFacilitatorRegistration({ hasNyPhysicalPresence, nyGrossCentsPrev4Quarters = 0, nySalesCountPrev4Quarters = 0 } = {}) {
  if (typeof hasNyPhysicalPresence !== 'boolean'
    || !cents(nyGrossCentsPrev4Quarters) || !cents(nySalesCountPrev4Quarters)) {
    return { registrationRequired: null, basis: 'owner_presence_facts_required' };
  }
  if (hasNyPhysicalPresence) {
    return { registrationRequired: true, basis: 'ny_physical_presence' };
  }
  const over = nyGrossCentsPrev4Quarters > 50_000_000 && nySalesCountPrev4Quarters > 100;
  return { registrationRequired: over, basis: over ? 'economic_threshold' : 'below_economic_threshold' };
}

// Apply at least 20 days before the first taxable sale; no taxable sales
// until the certificate is received.
export function certificateOfAuthorityTiming({ appliedAt = null, certificateReceived = false, firstTaxableSaleAt = null } = {}) {
  const applied = appliedAt === null ? null : time(appliedAt);
  const sale = firstTaxableSaleAt === null ? null : time(firstTaxableSaleAt);
  if ((appliedAt !== null && applied === null) || (firstTaxableSaleAt !== null && sale === null)) {
    throw new Error('Invalid certificate timing input');
  }
  const earliestByApplication = applied === null ? null : applied + 20 * DAY_MS;
  return {
    earliestSaleByApplicationRule: earliestByApplication === null ? null : iso(earliestByApplication),
    canMakeTaxableSale: certificateReceived === true
      && sale !== null && earliestByApplication !== null && sale >= earliestByApplication,
    blockers: [
      ...(applied === null ? ['application_not_submitted'] : []),
      ...(certificateReceived !== true ? ['certificate_not_received'] : []),
      ...(sale !== null && earliestByApplication !== null && sale < earliestByApplication
        ? ['sale_within_20_days_of_application'] : []),
    ],
  };
}

// Footwear under $110/pair: exempt from 4% NY state tax, fully exempt in
// NYC, some localities still tax. $110+ is fully taxable on entire price.
export function nyFootwearTaxability(priceCents) {
  if (!cents(priceCents)) throw new Error('Invalid price');
  const under110 = priceCents < 11_000;
  return {
    priceCents,
    stateTaxExempt: under110,
    nycFullyExempt: under110,
    someLocalitiesMayTax: under110,
    taxableOnEntirePrice: !under110,
    reportExemptOnScheduleH: under110,
  };
}

// ST-150 to each marketplace seller within 90 days of first facilitated
// sale, OR approved statement in the publicly available seller agreement.
export function st150Duty({ firstFacilitatedSaleAt = null, agreementStatementPublished = false, now = Date.now() } = {}) {
  if (agreementStatementPublished === true) {
    return { satisfiedByAgreement: true, issueBy: null, overdue: false };
  }
  const first = firstFacilitatedSaleAt === null ? null : time(firstFacilitatedSaleAt);
  const nowMs = time(now);
  if ((firstFacilitatedSaleAt !== null && first === null) || nowMs === null) {
    throw new Error('Invalid ST-150 input');
  }
  const issueBy = first === null ? null : first + 90 * DAY_MS;
  return {
    satisfiedByAgreement: false,
    issueBy: issueBy === null ? null : iso(issueBy),
    overdue: issueBy !== null && nowMs > issueBy,
  };
}

// --- Federal 1099-K / Stripe Connect responsibility ------------------------
// 2025/2026 federal TPSO threshold: gross > $20,000 AND > 200 transactions
// (both strict). State thresholds may be lower. By Stripe account type:
// Standard = Stripe files; Express/Custom = platform files. SoldKicks
// sellers are Express, so plan on the platform filing.
export function form1099K({ grossCents, transactionCount, connectAccountType = 'express' } = {}) {
  if (!cents(grossCents) || !cents(transactionCount)) throw new Error('Invalid 1099-K input');
  const federalThresholdMet = grossCents > 2_000_000 && transactionCount > 200;
  const filer = connectAccountType === 'standard' ? 'stripe'
    : ['express', 'custom'].includes(connectAccountType) ? 'platform' : null;
  return {
    federalThresholdMet,
    filer,
    platformMustFile: federalThresholdMet && filer === 'platform',
    stateThresholdMayBeLower: true,
  };
}
