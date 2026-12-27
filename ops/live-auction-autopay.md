# Ordinary live autopay — setup-only free bidding (Phase 11)

Status: **gated off everywhere.** `LIVE_AUCTION_AUTOPAY_ENABLED` defaults off,
the release-candidate SQL
(`supabase/release-candidates/ordinary-live-autopay-setup-only.sql`) is
**not applied to production**, and its DB controls
(`public.live_auction_controls`) default `false/false`. Nothing in this
document authorizes applying SQL, flipping a gate, or moving real money.

Charge type is **provisional pending the owner's destination-vs-direct-charge
comparison** (2026-12-26) and is not a final owner-approved model. The code
currently creates the winner PaymentIntent as a destination charge (platform
intent, `transfer_data.destination` = seller, `application_fee_amount` =
7% / 700bps). It is a single switch — `liveWinnerChargeType` in
`src/lib/live-auction-payment-policy.ts` — with the direct-charge flip steps
(Stripe-Account header, payment-method cloning, Connect webhook scope,
refund/receipt rework) documented at that switch. The SQL is charge-type
agnostic, so flipping needs no SQL change. Do not present the destination
charge as the decided model in launch material until the owner comparison
lands.

## Model

- **Eligibility is setup-only.** A verified account saves a card (Stripe
  Checkout `mode:'setup'`, off-session) plus U.S. shipping under consent
  `live-winner-charge-v3`: "Bidding is free — no hold is placed on your card.
  If you win, SoldKicks charges your saved card the winning amount
  automatically. If you don't win, you are never charged." Earlier consent
  versions do not carry over; buyers re-run setup once.
- **Bidding moves no money.** `placeEligibleLiveBid` re-verifies the saved
  card, then `place_eligible_live_bid` validates controls, room/round/exact
  amount, and a verified seller destination in one transaction and records
  the bid + payment snapshot. No PaymentIntent, no hold, no funds check.
  An outbid buyer can re-bid immediately. Each tap carries a client request
  UUID; a retry of the same tap returns the original bid, reuse with
  different parameters is a 409 conflict. Simultaneous bids serialize on the
  listing lock; the loser gets "The bid price changed…" and re-taps.
- **Only the winner is charged, once.** At close, settlement claims one
  order (7% fee and seller account pinned), creates the PaymentIntent
  unconfirmed with automatic capture and order metadata from birth, binds
  it to the order (bind-once), then confirms off-session. Per-order Stripe
  idempotency keys (`live-winner-charge-<order>`,
  `live-winner-confirm-<order>`) make crash/retry replay the same intent; a
  second charge for an order is impossible by construction.
- **Five-state feedback, immediate.** Seller and buyer see paid ("Paid ·
  Sold"), processing ("Payment processing · Do not ship yet" — pending is
  never shown as success), declined, needs_action ("Buyer approval required
  · Not sold"), or canceled ("Payment canceled · Not sold") via the
  end-flash response, 1.8s status poll, webhook
  (`payment_intent.succeeded|payment_failed|processing|canceled`, always
  re-retrieved, never trusting the payload), and the 15s worker.
- **Restart/relist on definitive failure only.** Declined, needs_action, or
  canceled — after Stripe confirms the intent is canceled with
  `amount_received=0` — enables one-click Restart Auction / Relist: same
  listing, photos, and price; new 30s round if the room is live, otherwise
  back to the queue. Processing can never restart. Old bids cannot be
  re-claimed (round fence).
- **Drain rule.** Turning the bidding flag or DB controls off stops new
  rounds, new bids, and new settlement claims, but settlement sync,
  restart, and legacy hold release keep running so in-flight money always
  resolves. Legacy pre-conversion holds/intents drain through the existing
  release lane and restart path; no new hold can be created (the hold RPCs
  are fail-closed stubs in the release candidate).

## Gates and sequencing

Two independent gates, both default closed:

1. App: `LIVE_AUCTION_AUTOPAY_ENABLED=true` (anything else = off). Gates
   card setup, starting automatic rounds, and autopay bids.
2. DB: `live_auction_controls.bidding_enabled` /
   `settlement_enabled` (default `false/false`, service_role can only read;
   flipping requires a deliberate privileged SQL action — no app route).

Known conflict: `productionStorefrontEnabled()` requires
`LIVE_AUCTION_AUTOPAY_ENABLED!=='true'`, so enabling autopay in production
silently disables the storefront test-mode rollout, and while that rollout
is on, live card setup is refused. Enabling this lane in production is an
explicit sequencing decision for the owner, separate from this conversion.
Rehearsal runs in Preview/sandbox where the storefront rollout is off.

Deployment sequence (each step separately authorized):

1. Drain legacy holds/processing payments with the old code (the release
   candidate's guard refuses to install otherwise; it never cancels a hold
   itself).
2. Apply the release-candidate SQL to the target database only after
   backup/restore verification. Controls stay `false/false`.
3. Deploy the Phase 11 app code. Before the SQL exists, bids fail closed
   with "This auction is temporarily paused" and settlement is a no-op;
   there is no fallback to the hold path.
4. Run the hosted test-mode rehearsal
   (`ops/live-auction-autopay-rehearsal.md`) in Preview + isolated Supabase
   + Stripe test mode. Record evidence.
5. Only on owner go: flip controls, then the env flag, in the rehearsed
   environment. Production enablement additionally needs the storefront
   sequencing decision and the charge-type decision.

To pause: flip controls and/or the flag off. New rounds/bids/claims stop;
in-flight settlement, restart, and legacy release drain. Never replace an
unresolved intent with a new charge, and never disable the worker while a
payment is processing.

Rollback: gates off, then re-apply the prior function definitions listed in
the release candidate header. New tables are additive; never drop
`live_bid_requests`/`live_auction_controls` as an operational rollback once
used. v3 consents remain valid setup records.

## Worker

`ops/schedule-live-auction-autopay.sql` schedules the 15s pg_cron probe
(`list_due_automatic_live_winners` / `list_releasable_live_bid_holds`) into
`GET /api/cron/live-auction-auto` (CRON_SECRET bearer). The endpoint drains
settlement/release even when bidding is gated off. Webhook subscriptions
must include `payment_intent.canceled` in addition to
`succeeded|payment_failed|processing` and the setup/payment-method events.
