# Independent seller direct-charge path (not enabled)

Applies to SoldKicks only. Keep all existing Official Drops and legacy order handling intact. Do not change Stripe production configuration or advertise independent seller checkout until the written terms and technical release gates below pass.

## Stripe review and Dashboard

1. Select the SoldKicks platform. Open Connect setup → Confirm your integration choices. Distinguish the existing destination-charge implementation (independent live payments disabled) from the requested move to seller-collected direct charges.
2. Request Stripe-hosted seller onboarding, identity verification, the full Stripe Dashboard, Stripe collecting processing fees from each seller, and Stripe responsible for unrecoverable eligible connected-account negative balances. SoldKicks remains the seller only on Official Drops and charges no marketplace commission there.
3. Do not accept a product or agreement as part of a questionnaire submission unless reviewed and authorized. Verify in writing the exact allowed live configuration, any exceptions or reserves, additional fees (including Radar), and how to keep existing Official Drops fraud settings unchanged. Dashboard confirmation is not a code migration.

## Release scope and infrastructure

- First release candidate: a single independent U.S. seller per fixed-price Stripe-hosted Checkout. Capture the 7% application fee using server-priced integer cents, never a client-supplied fee. Stripe processing fees are separate. No transfer destination on a direct charge.
- Never reuse a platform-scoped Stripe customer, payment method, Checkout session or PaymentIntent ID in a seller account call. A buyer may enter their card in seller-scoped hosted Checkout. Seller-scoped saved cards, multi-seller cart, auctions, transfers, dropship splits and delivery-gated release of funds are out of scope until independently tested and approved.
- Use a separately signed Connect events webhook. Require matching event account and payment mode, and re-fetch seller-scoped money objects. Reconcile the order/session/intent/amount/currency/application fee against a server-reserved immutable snapshot. Do not identify the recipient seller or routing model from caller-controlled metadata alone.
- Do not flip the generic legacy payment flag. Add immutable explicit payment routing data for direct orders before exposing the flow (or use a dedicated ledger). Do not infer direct charges from the presence of a connected account: legacy destination orders already have one. Preserve existing payment records for refunds and webhook replays.
- Direct refunds and disputes affect the seller’s balance first. A direct refund must use the seller-scoped Stripe call; do not send legacy destination reversal flags. Decide and test whether and how SoldKicks returns its application fee, including partial refunds, before release. Do not remove the existing fulfillment and seller gates without an approved replacement.

## Minimum Sandbox matrix before any production proposal

Test the actual Stripe-hosted flow on the isolated SoldKicks Sandbox using an approved U.S. test connected account. Do not route real cards, charges, refunds or payouts through these checks.

- Correct seller/active U.S. account/capability and Stripe pricing/liability settings; unverified/mismatched sellers and ineligible accounts rejected server-side.
- Correct SKU/size/price, server-calculated 7% fee, dropped or manipulated quantities rejected, cancel/expire releases reserved stock; successful payment completes order once.
- Decline, double submit, wrong seller/mode/fee/currency, replay, out-of-order events, and payment received after a cancellation. Confirm order state is never inferred from the browser redirect alone.
- Full and partial seller-scoped refunds, Stripe fee/application-fee treatment, dispute state, buyer/seller confirmation, own-order shipping access and other sellers denied.
- Production-facing boundary continues to reject independent checkout until the exact new release is approved. Official Drops webhooks, refunds, products and 0% fee stay on the original path.
- Preview and production releases must wait for free deployment capacity; no overlap with other queued SoldKicks production writers.

### Sandbox-specific release candidate

Install `supabase/release-candidates/soldkicks-direct-sandbox.sql` in Sandbox `uorfkmptxsgwdkezacyc` only after reviewing the rollback test. Do not put this in the production migration directory. Enroll only explicit synthetic fixture listings in `soldkicks_direct_qa.fixtures`; a database operator registers the exact listing, buyer, and connected test account, and listing names must be prefixed `Sandbox QA Direct `. Only a test-connected U.S. seller with matching verified profile/account, the single approved test buyer, and active fixed-price inventory are eligible. Checkout and refund preview permissions are distinct; no live card or key may be substituted.

Host only on a protected SoldKicks Preview connected to the Sandbox database. Required server-only configuration: `STRIPE_MODE=test`, `SOLDKICKS_CONNECT_DIRECT_SANDBOX=enabled`, `SOLDKICKS_CONNECT_SANDBOX_KEY`, `SOLDKICKS_CONNECT_SANDBOX_SELLER`, `SOLDKICKS_CONNECT_DIRECT_SANDBOX_BUYER_ID`, and `SOLDKICKS_CONNECT_DIRECT_SANDBOX_WEBHOOK_SECRET`. Use a distinct signed test-mode Connect destination for the Sandbox webhook. Keep every routing and key flag off in Production. Do not transfer live Stripe credentials or private shipping data through chat, logs, or GitHub.

Stripe expiration is authoritative once bound. Before binding, a lost response does not silently free the order; retry only the same unexpired idempotent Checkout operation. If the binding is interrupted and the reservation expires, reconcile the connected-account test session by its order marker before clearing the fixture; never blindly free or sell the item twice. Keep existing order rows and associated Stripe objects to handle signed retries. The test refund ledger does not enable real fulfillment/refunds, restore inventory, or replace the separate seller cancellation flow.
