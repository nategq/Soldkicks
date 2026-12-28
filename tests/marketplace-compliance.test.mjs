import assert from 'node:assert/strict';
import test from 'node:test';
import {
  complianceCountersEnabled,
  evaluateInformSeller,
  nyFacilitatorRegistration,
  certificateOfAuthorityTiming,
  nyFootwearTaxability,
  st150Duty,
  form1099K,
} from '../src/lib/marketplace-compliance.mjs';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-27T12:00:00Z');
const sale = (daysAgo, grossCents, extra = {}) => ({
  soldAt: NOW - daysAgo * DAY,
  grossCents,
  condition: 'new',
  paymentProcessedByMarketplace: true,
  ...extra,
});

test('compliance counters are gate-closed by default', () => {
  assert.equal(complianceCountersEnabled({}), false);
  assert.equal(complianceCountersEnabled({ SOLDKICKS_COMPLIANCE_COUNTERS_ENABLED: 'true' }), false);
  assert.equal(complianceCountersEnabled({ SOLDKICKS_COMPLIANCE_COUNTERS_ENABLED: 'enabled' }), true);
});

test('INFORM: 200 new sales + $5,000 in 12 months is high-volume, collect in 10 days', () => {
  const sales = Array.from({ length: 200 }, (_, i) => sale(i % 300, 2_500));
  const r = evaluateInformSeller({ sales, now: NOW });
  assert.equal(r.highVolume, true);
  assert.equal(r.bestWindow.salesCount, 200);
  assert.equal(r.bestWindow.grossCents, 500_000);
  assert.equal(r.disclosureRequired, false);
  assert.ok(Date.parse(r.collectBy) > NOW - 300 * DAY);
});

test('INFORM: used goods and off-platform payments do not count', () => {
  const sales = [
    ...Array.from({ length: 150 }, (_, i) => sale(i, 10_000)),
    ...Array.from({ length: 100 }, (_, i) => sale(i, 10_000, { condition: 'used' })),
    ...Array.from({ length: 100 }, (_, i) => sale(i, 10_000, { paymentProcessedByMarketplace: false })),
  ];
  const r = evaluateInformSeller({ sales, now: NOW });
  assert.equal(r.highVolume, false);
  assert.equal(r.bestWindow.salesCount, 150);
  assert.equal(r.salesRemaining, 50);
});

test('INFORM: sales spread beyond any 12-month window do not qualify', () => {
  const sales = [
    ...Array.from({ length: 120 }, (_, i) => sale(700 - i, 5_000)),
    ...Array.from({ length: 120 }, (_, i) => sale(100 - (i % 90), 5_000)),
  ];
  assert.equal(evaluateInformSeller({ sales, now: NOW }).highVolume, false);
});

test('INFORM: $20,000 annual gross triggers disclosure for high-volume sellers', () => {
  const sales = Array.from({ length: 200 }, (_, i) => sale(i % 200, 10_000));
  const r = evaluateInformSeller({ sales, now: NOW });
  assert.equal(r.highVolume, true);
  assert.equal(r.annualGrossCents, 2_000_000);
  assert.equal(r.disclosureRequired, true);
});

test('NY facilitator: presence requires registration; threshold only without presence', () => {
  assert.deepEqual(
    nyFacilitatorRegistration({ hasNyPhysicalPresence: true }),
    { registrationRequired: true, basis: 'ny_physical_presence' },
  );
  assert.equal(nyFacilitatorRegistration({
    hasNyPhysicalPresence: false, nyGrossCentsPrev4Quarters: 50_000_001, nySalesCountPrev4Quarters: 101,
  }).registrationRequired, true);
  assert.equal(nyFacilitatorRegistration({
    hasNyPhysicalPresence: false, nyGrossCentsPrev4Quarters: 50_000_000, nySalesCountPrev4Quarters: 500,
  }).registrationRequired, false);
  // Unknown presence facts must never be assumed.
  assert.equal(nyFacilitatorRegistration({}).registrationRequired, null);
});

test('Certificate of Authority: 20-day rule and no sales before receipt', () => {
  const appliedAt = '2027-01-01T00:00:00Z';
  assert.equal(certificateOfAuthorityTiming({
    appliedAt, certificateReceived: true, firstTaxableSaleAt: '2027-01-20T00:00:00Z',
  }).canMakeTaxableSale, false);
  assert.equal(certificateOfAuthorityTiming({
    appliedAt, certificateReceived: true, firstTaxableSaleAt: '2027-01-21T00:00:00Z',
  }).canMakeTaxableSale, true);
  const blocked = certificateOfAuthorityTiming({ firstTaxableSaleAt: '2027-02-01T00:00:00Z' });
  assert.equal(blocked.canMakeTaxableSale, false);
  assert.ok(blocked.blockers.includes('certificate_not_received'));
});

test('NY footwear: under $110 exempt, $110+ taxable on entire price', () => {
  assert.equal(nyFootwearTaxability(10_999).stateTaxExempt, true);
  assert.equal(nyFootwearTaxability(10_999).nycFullyExempt, true);
  assert.equal(nyFootwearTaxability(11_000).taxableOnEntirePrice, true);
  assert.equal(nyFootwearTaxability(11_000).stateTaxExempt, false);
});

test('ST-150: agreement statement satisfies; otherwise 90-day clock', () => {
  assert.equal(st150Duty({ agreementStatementPublished: true }).satisfiedByAgreement, true);
  const r = st150Duty({ firstFacilitatedSaleAt: NOW, now: NOW + 91 * DAY });
  assert.equal(r.overdue, true);
  assert.equal(st150Duty({ firstFacilitatedSaleAt: NOW, now: NOW + 89 * DAY }).overdue, false);
});

test('1099-K: strict >$20,000 AND >200; Express means platform files', () => {
  assert.equal(form1099K({ grossCents: 2_000_000, transactionCount: 201 }).federalThresholdMet, false);
  assert.equal(form1099K({ grossCents: 2_000_001, transactionCount: 200 }).federalThresholdMet, false);
  const r = form1099K({ grossCents: 2_000_001, transactionCount: 201 });
  assert.equal(r.federalThresholdMet, true);
  assert.equal(r.filer, 'platform');
  assert.equal(r.platformMustFile, true);
  assert.equal(form1099K({
    grossCents: 2_000_001, transactionCount: 201, connectAccountType: 'standard',
  }).platformMustFile, false);
});
