# SoldKicks Public Activation Checklist

Date: 2026-12-26 (EST). Owner decisions applied: Direct Charges preferred
(21:12 EST), 7% commission, sole proprietor / lowest cost, $0 spending
without approval, no feature permanently pilot/preview. This is an ordered
sequence; each step names its owner decision point. Nothing here opens a
gate by itself.

## Stage 0 — Done in code (merged, gates closed)
- [x] DropWatch feed to Jan 29 2027, 9:30 AM secondary check, provenance (PR #196)
- [x] $10 hold removed, five-state payment feedback, one-click restart (PR #197/#199)
- [x] Seller earnings transparency, gate-driven public enrollment, unlock runbook (PR #198)
- [x] Marketplace filters, loading/error states, badges, a11y (PR #200)
- [x] Timed-auction + public-broadcast policies, direct-charge 7% (PR #201)
- [x] Calendar next-month default, 50/25/25 featured mix (PR #202)
- [x] SmartScan gating/locking/seeding policy, autopay setup-only (PR #203)
- [x] Community rooms/DM schema, live-chat safety, order-group planner, search (PR #204)
- [x] Direct-charges convergence: legacy checkout + autopay lane (this branch)

## Stage 1 — Backup & restore (blocks all prod SQL)
1. Owner: re-enter raw Supabase PAT via Secure Vault (read-only scope).
2. Verify access (harmless read), export schema/data/storage manifest.
3. Encrypt AES-256, key stored separately; owner confirms archive location.
4. Isolated restore drill (local Postgres 17 ready) + count/RLS/hash checks.
   **Pass criteria:** restore boots, row counts match manifest, no prod writes.
   *Decision: archive/key custody.*

## Stage 2 — Business registrations (parallel, lowest cost)
1. DBA Business Certificate, county of business address ($100 NYC / $25 else).
   *Decision: business address/county + fee approval.*
2. Free EIN (sole proprietor) if no existing sole-prop EIN. *Decision: EIN status.*
3. NY Certificate of Authority via NY Business Express, ≥20 days before
   first NY taxable sale; ST-150 to sellers within 90 days; quarterly ST-100.
4. Stripe Tax Basic (0.5% / $0.50 per txn) — *decision: per-transaction cost
   approval*; verify platform-liable tax on direct charges in test mode.
   Until then NY shipping exclusion stays.

## Stage 3 — Apply SQL candidates, flags OFF (after Stage 1)
Order (each: sandbox rehearsal → apply default-closed → verify counts):
1. Buy Now live-beta SQL, then single-order pilot SQL (intake closed, ≤3
   sellers, $750 cap, pilot disabled).
2. Ordinary live autopay setup-only + canceled-state SQL (controls false).
3. Timed-auction live settlement SQL (default-closed).
4. Community rooms/DM/moderation + search RPC candidates (flags false).
5. SmartScan audit/seeding/base-schema candidates (gates off).
   *Decision: approve each mount after rehearsal evidence.*

## Stage 4 — Hosted test-mode rehearsals (no real money)
- Buy Now: success/decline/3DS/refund/dispute simulation, payout routing,
  fee-payer + losses-collector verification, 1099-K filer confirmation.
- Live + timed auctions: free bidding, winner-only direct charge, PM clone,
  five-state feedback, failed-payment restart/relist, duplicate prevention.
- Community/live chat: rooms, DMs, report/block/host moderation.
- SmartScan: barcode/label/visual with seeded canary; device matrix
  iPhone Safari / Android Chrome / desktop / installed PWA.
   *Decision: sign off rehearsal evidence per lane.*

## Stage 5 — Onboarding-only public posture
- Flip public seller enrollment gate (enroll + identity + Stripe Connect,
  no payments yet). Verify seller eligibility end-to-end with a real
  volunteer seller. Community gate flip after moderation rehearsal.
   *Decision: enrollment + community opening.*

## Stage 6 — Capped beta
- Arm Buy Now pilot under caps (≤3 sellers, $750 exposure, NY excluded
  until Stage 2 complete); invite cohort; monitor refunds/disputes/payouts.
- Enable timed auctions + public broadcasting for beta sellers.
   *Decision: beta cohort + caps.*

## Stage 7 — Stepwise cap raises
- Seller-cap schema migration (raise max_sellers in steps), exposure caps,
  broadcast eligibility widening, order-group checkout route after
  reservation/webhook prerequisites. Each raise needs clean beta metrics.
   *Decision: each cap raise.*

## Stage 8 — GO / NO-GO for unrestricted launch
GO requires all: DropWatch ≥90% authorized exact-SKU photos next-30-days +
3 days sync evidence; Buy Now rehearsal passed + caps owner-set; NY tax
documented or exclusion owner-approved; non-winners never charged (tests);
payout reconciliation demonstrated; backup restore passed; suite 100% green
+ device QA signed; admin fail-closed verified. Any missing = NO-GO for
unrestricted launch (capped beta may continue).

## Standing rules
- Direct Charges everywhere for independent sellers; 7% application fee;
  seller pays Stripe fees (fees_collector=stripe), losses_collector=stripe.
- Free bidding, no holds, winner-only payment, pending ≠ success.
- Logo/theme/cart/nav preserved; $0 spending without owner approval;
  isolation from SixthHost/Emarven/ORIVIQ/VESQIX.
