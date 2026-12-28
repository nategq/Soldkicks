# Marketplace compliance counters (gate-closed)

Date: 2026-12-27. Policy/planning code only — nothing is collected, filed,
or enabled, no gate opens, no payment path changes, $0 spent. Not legal or
tax advice; counsel/CPA confirmation before first taxable sale.

`src/lib/marketplace-compliance.mjs` encodes thresholds verified against
FTC INFORM Consumers Act guidance, NY Tax Dept marketplace-provider /
ST-150 / footwear rules, IRS Form 1099-K FAQs, and Stripe Connect 1099
responsibility by account type:

- **INFORM Consumers Act** — high-volume seller = 200+ separate sales of
  new/unused products **and** $5,000+ gross in any continuous 12 months
  within the past 24, counting only marketplace-payment-processed sales.
  Then: collect bank/contact/tax-ID within 10 days, verify, annual
  certification, suspend non-compliant sellers, suspicious-activity
  reporting. Seller-identity disclosure at $20,000+ annual gross.
  `evaluateInformSeller` uses a sliding 12-month window and reports
  remaining headroom so triggers can fire before the deadline.
- **NY facilitator registration** — NY physical presence means register
  and collect/remit on facilitated NY-delivered sales regardless of seller
  location; the $500,000 + >100-sales threshold applies only with no NY
  presence. Unknown presence returns `registrationRequired: null` — owner
  facts are never assumed.
- **Certificate of Authority** — apply ≥20 days before first taxable sale;
  no taxable sales until the certificate is received.
- **NY footwear** — under $110/pair exempt from 4% state tax (fully exempt
  in NYC, some localities still tax; Schedule H); $110+ taxable on the
  entire price.
- **ST-150** — issue to each seller within 90 days of first facilitated
  sale, or publish the approved statement in the seller agreement.
- **1099-K** — federal threshold is strict: gross > $20,000 **and**
  > 200 transactions; state thresholds may be lower. Express/Custom
  Connect = platform files; Standard = Stripe files. SoldKicks sellers
  are Express, so the platform must plan to file.

## Wiring (future, behind gates)

Counters stay off unless `SOLDKICKS_COMPLIANCE_COUNTERS_ENABLED=enabled`.
Before launch: persist per-seller aggregates (new/unused, marketplace-
processed), the first-qualified date (starts the 10-day clock), annual
gross for disclosure, first facilitated-sale date per seller (ST-150
clock), and NY-delivered totals. No SQL in this change; schema work waits
for the verified-backup gate like all production SQL.

## Owner inputs still required (secure entry / portals only, never chat)

Business address + county, NY physical-presence facts, existing-EIN
capacity (sole proprietor vs other), DBA spend approval ($25 non-NYC /
$100–$120 NYC + copies/notary), target first-taxable-sale date (starts the
20-day clock), and Stripe Tax per-transaction cost approval (deferred
until after the Certificate of Authority). Sole proprietor, no LLC; LLC
re-evaluated after sufficient revenue.
