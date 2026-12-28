export const complianceCountersGate: string;
export function complianceCountersEnabled(env?: Record<string, string | undefined>): boolean;

export const informThresholds: Readonly<{
  salesCount: number;
  grossCents: number;
  disclosureGrossCents: number;
  collectWithinDays: number;
  windowMonths: number;
  lookbackMonths: number;
}>;

export type InformSale = {
  soldAt: string | number;
  grossCents: number;
  condition?: string;
  paymentProcessedByMarketplace?: boolean;
};

export type InformEvaluation = {
  highVolume: boolean;
  bestWindow: {
    salesCount: number;
    grossCents: number;
    windowStart: string | null;
    windowEnd: string | null;
  };
  salesRemaining: number;
  grossRemainingCents: number;
  disclosureRequired: boolean;
  annualGrossCents: number;
  collectBy: string | null;
};

export function evaluateInformSeller(input?: {
  sales?: InformSale[];
  now?: string | number;
}): InformEvaluation;

export function nyFacilitatorRegistration(input?: {
  hasNyPhysicalPresence?: boolean;
  nyGrossCentsPrev4Quarters?: number;
  nySalesCountPrev4Quarters?: number;
}): { registrationRequired: boolean | null; basis: string };

export function certificateOfAuthorityTiming(input?: {
  appliedAt?: string | number | null;
  certificateReceived?: boolean;
  firstTaxableSaleAt?: string | number | null;
}): {
  earliestSaleByApplicationRule: string | null;
  canMakeTaxableSale: boolean;
  blockers: string[];
};

export function nyFootwearTaxability(priceCents: number): {
  priceCents: number;
  stateTaxExempt: boolean;
  nycFullyExempt: boolean;
  someLocalitiesMayTax: boolean;
  taxableOnEntirePrice: boolean;
  reportExemptOnScheduleH: boolean;
};

export function st150Duty(input?: {
  firstFacilitatedSaleAt?: string | number | null;
  agreementStatementPublished?: boolean;
  now?: string | number;
}): { satisfiedByAgreement: boolean; issueBy: string | null; overdue: boolean };

export function form1099K(input: {
  grossCents: number;
  transactionCount: number;
  connectAccountType?: string;
}): {
  federalThresholdMet: boolean;
  filer: string | null;
  platformMustFile: boolean;
  stateThresholdMayBeLower: boolean;
};
