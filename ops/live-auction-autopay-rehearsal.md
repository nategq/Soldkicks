# Hosted test-mode rehearsal — ordinary live autopay (Phase 11)

Purpose: prove the setup-only conversion end to end before any gate opens
anywhere real. **$0, Stripe test mode only, no real cards, no real money.**
This script is a plan to execute under separate authorization; running it
is not authorized by the Phase 11 code/SQL landing, and it must never point
at production Supabase, production Stripe keys, or the production domain.

Charge type during rehearsal is the provisional destination charge pending
the owner's destination-vs-direct comparison; record which charge type was
rehearsed. If the owner later chooses direct charges, re-run this script
after the flip (see `liveWinnerChargeType` in
`src/lib/live-auction-payment-policy.ts`).

## Environment

- Preview deployment of the Phase 11 branch (not production).
- Isolated Supabase project (sandbox) with all migrations applied, then
  `supabase/release-candidates/ordinary-live-autopay-setup-only.sql`
  applied to the sandbox only. Verify controls read `false/false` after
  applying.
- Stripe **test mode** keys and webhook secret only; `STRIPE_MODE=test`;
  `LIVE_AUCTION_AUTOPAY_ENABLED=true` in Preview only. Storefront rollout
  off (it is, outside production).
- Webhook endpoint subscribed to `checkout.session.completed`,
  `payment_intent.succeeded`, `payment_intent.payment_failed`,
  `payment_intent.processing`, `payment_intent.canceled`,
  `setup_intent.succeeded`, `payment_method.attached`,
  `payment_method.detached`.
- Worker: pg_cron per `ops/schedule-live-auction-autopay.sql` against the
  sandbox URL, or manual `GET /api/cron/live-auction-auto` calls with the
  sandbox CRON_SECRET.
- Flip sandbox controls via privileged SQL only:
  `update public.live_auction_controls set bidding_enabled=true,
  settlement_enabled=true, updated_at=clock_timestamp(),
  updated_by='rehearsal' where id;`

Cast: one verified test seller (Connect test account, charges enabled),
two test buyers with U.S. shipping details.

## Script

1. **Setup-only eligibility.** Buyers A and B complete live card setup
   (consent v3 copy visible) with test card `4242 4242 4242 4242`. Verify:
   SetupIntent succeeded off-session, consent rows present, and **zero
   PaymentIntents/holds exist in Stripe** for either buyer.
2. **Free bidding.** Seller starts a 30s automatic round. A bids, B
   outbids, A re-bids **immediately** (no clearing wait). Fire simultaneous
   same-amount bids from A and B: exactly one is accepted, the loser sees
   the price-changed message and succeeds at +$5. Verify zero
   PaymentIntents were created during bidding and no `live_bid_holds` rows
   exist for the listing.
3. **Idempotency and disconnects.** Replay a bid POST with the same
   `requestId` (simulated lost response): same bid returned, high bid
   unchanged. Reuse that `requestId` with a different amount: 409. Close
   the winning buyer's browser mid-round: the round still settles.
4. **Winner charge success.** Round ends with the 4242 card winning.
   Verify exactly one PaymentIntent: automatic capture, amount = winning
   bid, `application_fee_amount` = 7% (700bps, round-half-up),
   destination = seller test account (provisional charge type — record
   it), metadata carries the order id from creation. Order is
   `awaiting_shipment` with snapshot shipping, listing `sold`, seller sees
   "Paid · Sold", buyer sees payment confirmed. Replay the webhook and
   fire duplicate settlement/cron ticks: still one intent, one order, one
   purchase email.
5. **Decline + restart.** New round; winner's saved card is
   `4000 0000 0000 9995` (insufficient funds). Seller sees
   declined/not-sold within one status poll; no shipment state. One-click
   Restart Auction / Relist: intent verified canceled in Stripe, listing
   preserved (same photos/price), new 30s round while the room is live.
   Repeat the queue variant with the room ended. Re-run and sell
   successfully. Verify no second charge attempt on the failed order.
6. **Auth-required and canceled.** Winner card `4000 0025 0000 3155`
   (authentication required): seller sees buyer-approval-required/not-sold,
   restart works after cancel. Separately, cancel a processing winner
   intent in the Stripe test dashboard: seller sees canceled/not-sold
   (distinct from declined) and restart works.
7. **Pending honesty.** After a round closes, briefly disable the worker
   and block webhook delivery: UI shows processing/do-not-ship, restart is
   absent and the recovery endpoint refuses. Restore both: the payment
   resolves to a terminal state with no duplicate intent.
8. **Gates.** Set sandbox controls `false/false`: new automatic round and
   new bid are refused with clear copy; an in-flight settlement still
   drains to terminal; restart still works. Remove
   `LIVE_AUCTION_AUTOPAY_ENABLED` from Preview: same behavior. Confirm
   production env is untouched (flag absent/off, release candidate not
   applied, controls table absent or false/false).

## Pass criteria and evidence

Record for each step: Stripe test PaymentIntent ids, order ids, listing
ids, fee amounts, and screenshots of each seller state (paid, processing,
declined, needs_action, canceled) plus the restart outcomes. Any duplicate
intent/order, any hold during bidding, pending shown as success, or restart
from processing is a fail — stop, keep gates closed, and fix before
retrying.

Local pre-checks that must be green before this rehearsal:
`tests/live-winner-autopay.test.mjs` and
`tests/ordinary-live-autopay-setup-only.test.mjs` (PGlite execution of the
release candidate), plus typecheck/lint/full suite. The hosted-schema SQL
suite `tests/ordinary-live-autopay-setup-only.sql` may be run against the
sandbox database (it rolls back).

Teardown: controls back to `false/false`, flag removed from Preview,
webhook/worker pointed away from the rehearsal deployment. Leave sandbox
test data in place for audit; do not copy it anywhere production-shaped.
