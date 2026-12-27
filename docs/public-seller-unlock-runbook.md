# Public Seller Access — Unlock Runbook

Owner objective (2026-12-26): SoldKicks operates as an open, customer-driven
marketplace. Free registration; public seller enrollment without a private
invitation; identity verification and Stripe Connect onboarding; the same
account buys and sells; independent storefronts; Buy Now, timed auctions and
live video auctions with mobile broadcasting. Final state is unrestricted
access for eligible, verified sellers and buyers — not an administrator-only
marketplace.

Temporary launch restrictions come off only after security, backup, payment
and compliance requirements are complete. Nothing in this runbook opens a
gate by itself; each step is a separate, deliberate owner decision.

## Where the restrictions live today

1. **Code gate** — `independentSellerOnboardingEnabled`
   (`src/lib/seller-country.ts`). Production is closed by default and opens
   only when `SOLDKICKS_PUBLIC_SELLER_ENROLLMENT=enabled` **and**
   `STRIPE_MODE=live`. Test/preview behavior is unchanged.
2. **Env posture gates** — ordinary Buy Now lane
   (`src/lib/ordinary-buy-now-live-gates.ts`): live / onboarding-only /
   webhook-verify-only, intake pause; contradictory config fails closed.
3. **Database controls (release candidates, not yet applied)** —
   `intake_open=false` default, invites table, `max_sellers` schema-capped
   at ≤3, $5–$250/order, 1 open order/seller, $750 platform exposure
   (`supabase/release-candidates/soldkicks-ordinary-buy-now-live-beta.sql`).
   The Buy Now invite requirement lives here, not in the UI.
4. **Pilot pinning** — live broadcast entry is pinned to a single profile
   plus invite-token session match; open-seller auction onboarding live
   scope needs its dedicated restricted key and enable flag.
5. **Admin pin** — production admin profile is pinned and fail-closed.
6. **Tax** — NY shipping is excluded and no sales tax is collected yet.

## Unlock sequence

0. **Prerequisites.** Encrypted production database backup with an isolated
   restore drill; NY sales-tax path documented with evidence (collection or
   owner-approved exclusion — never represented as complete without proof);
   security advisers reviewed; hosted test-mode end-to-end rehearsal
   (successful, declined, authentication-required, pending and canceled
   payments; auction restart/relist); device QA (iPhone/Safari,
   Android/Chrome, desktop, installed PWA). Phase 1 (DropWatch) and
   Phase 2 (auction no-hold model) merged.
1. **Code readiness behind gates.** Earnings transparency (sale, 7%
   commission, estimated processing, estimated net proceeds, payout status
   distinguishing payment success from payout availability) and the
   gate-driven enrollment entry ship with production defaults closed.
   *(This step.)*
2. **Onboarding-only posture in production.** Set the ordinary lane to
   onboarding-only with intake paused: the public can enroll and verify
   identity on Stripe; no listings intake and no payments. Monitor
   verification completion and support load.
3. **Apply Buy Now beta SQL (owner decision).**
   `reserve_ordinary_buy_now_live_beta` exists only in
   `supabase/release-candidates/`; apply
   `soldkicks-ordinary-buy-now-live-beta.sql` first, then
   `soldkicks-ordinary-buy-now-single-order-pilot.sql` (the 3-arg function
   replaces the 2-arg one). Keep `intake_open=false` and invites empty:
   applying is preparatory, opening intake is a later decision. Rehearse
   with the owner and 1–2 known sellers under the caps; invites here are a
   rehearsal control, not the permanent model.
4. **Open intake with stepwise caps.** A follow-up migration must relax the
   `max_sellers` ≤3 schema check and raise exposure caps in steps
   (sellers, per-order, platform exposure), watching disputes, failed
   payments and support. NY remains excluded until the tax path resolves
   or the owner approves the exclusion explicitly.
5. **Public live hosting.** Enable open-seller live onboarding scope after
   Phase 2's free-bidding / winner-only-payment model, immediate payment
   feedback (successful / declined / authentication required / pending /
   canceled — pending is never shown as successful) and one-click
   Restart Auction / Relist are verified in hosted testing, including
   mobile broadcasting.
6. **Remove remaining restrictions** only when every GO criterion in the
   master readiness report passes. Emergency transaction controls and
   owner moderation stay in place permanently.

## Standing guardrails

- 7% marketplace commission; free bidding, winner-only payment, no
  first-bid authorization hold.
- $0 additional spending without owner approval; no unauthorized
  real-money transactions; test-mode/sandbox rehearsal before live money.
- No redesign: Knicks orange/blue/dark branding, logo, layouts and
  dashboards are preserved.
- Project isolation from SixthHost, Emarven, ORIVIQ, VESQIX and other
  businesses, including Stripe credentials and webhooks.
