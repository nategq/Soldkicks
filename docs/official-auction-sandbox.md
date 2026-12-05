# Direct-to-SoldKicks Official Auction Sandbox

This draft is not a production switch. Fixed-price, published, in-stock
Official Drops continue to use their separate live checkout. Public timed
bids and live auctions are unchanged. Third-party seller enrollment, transfers,
and destination charges remain outside this feature.

## Isolated Preview

Use a separate Supabase project with its own administrator, synthetic buyers,
Official inventory, and test rooms. Never use the database behind soldkicks.com.
Apply the base SoldKicks schema and migrations including
`20261204211000_official_preview_auctions.sql` to that isolated database only.

Set the following Vercel Preview-only variables with sensitive values entered
directly in the provider's secret settings:

- `STRIPE_MODE=test` and `OFFICIAL_AUCTION_SANDBOX=enabled`.
- `OFFICIAL_AUCTION_SANDBOX_DATABASE_REF`: isolated Supabase project ref; the
  Preview project's public URL, auth credentials, and service role must also
  point at that same test project.
- `OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY` and
  `OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM`: dedicated Sandbox key and its exact
  account ID. The API does not fall back to existing marketplace or live keys.
- Optional `OFFICIAL_AUCTION_SANDBOX_WORKER_KEY`: independent secret of at least
  32 characters. An isolated scheduler can POST to
  `/api/official-auction-sandbox?worker=1` with this Bearer token. No scheduler
  is registered by this change. Administrators can settle manually in Preview.

Open `/official-auction-sandbox` on the Vercel deployment hostname. The admin
uses an approved, stocked Official listing and, for a live test, an active room
owned by that admin. The lot reserves one unit atomically without altering the
legacy room pin or advertising the test lot on public production. Other
available units can still use separate Buy Now reservations.

Buyers must be signed in, use Stripe-hosted Sandbox card setup for the exact
auction, give a synthetic US shipping address, and consent to the winner charge.
The exact opening bid is accepted only with a verified manual authorization;
later bids increment by $5. Timed tests are limited to 24 hours; room tests to
10 minutes. Stripe's actual capture deadline must be at least one hour after
close. Late, stale, outbid, or unqualified holds are released. An ambiguous
Stripe response leaves the same reservation pending, never creating a second
authorization on retry. An authorized admin can reconcile a known intent;
only exact verified Stripe evidence can close pending work.

Close commits one winner and a pending Official order before provider capture.
Verified Sandbox capture finalizes that same order with private shipping and
the reserved supplier/cost snapshots. Expiry restores the held unit only when
all associated authorizations are terminal. The default draft does not send
emails, forward addresses to suppliers, transfer money to sellers or trigger
bank payouts.

The opt-in auction branch runs a read-only connection check during its Vercel
Preview build. It verifies that the Supabase API answers both public and
service-role reads, and that Stripe reports the exact account ID in test mode.
Neither check creates a payment, customer, order, or shipment. Production
builds and unrelated Preview branches never run these requests.

## Verification before production

1. Run the disposable PostgreSQL fixture and mocked route/provider tests.
2. Run the dedicated Stripe-only smoke on an actual isolated test account using
   the opt-in safeguards in `scripts/official-auction-sandbox-smoke.mjs`. This
   exercises real Stripe test requests but deliberately does not create app orders.
3. In the isolated Preview, test both timed and in-room lots with two test
   bidders. Check overselling, failed or insufficient-funds authorization,
   outbid release, concurrent bids, close retry, winner-only capture, expiry
   restock, and paid order visibility in Official fulfillment. Verify a
   supplier-fulfilled test order without dispatching it.
4. Keep this draft unmerged until real Sandbox tests pass. Production
   activation needs separate live-mode routing, signed webhook and refund
   reconciliation, and a controlled rollout. This Preview-only API returns
   404 in Production even if the code is deployed there.
