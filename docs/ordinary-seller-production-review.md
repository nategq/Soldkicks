# Ordinary seller production release review

**Review only. Independent live enrollment, checkout and seller payouts remain off.**
This branch ports the photo-selection and publish-feedback changes from
`soldkicks/ordinary-photo-review` to the existing fixed-price UI. It does not merge
or repurpose the Sandbox workspace. The review branch does not auto-deploy.
The ordinary lane has new isolated routes and a staged migration. No live credentials,
webhook destinations, auction settings, Official Drops, or bidding workflows are changed.

## Selected model: Stripe separate charges and transfers

Checkout creates a platform charge and does not automatically credit the seller.
After verified carrier pickup, SoldKicks can transfer that order’s net share to
the connected Express account, retaining the existing 7% fee. The connected
account's standard payout schedule applies only after that transfer; custom
Express payout locks are not required for this flow. Stripe still debits the
platform for refunds and disputes. A reversal can fail, and a platform refund
does not automatically reverse a separate transfer. Do not describe this as escrow.

References: [Stripe separate charges and transfers](https://docs.stripe.com/connect/separate-charges-and-transfers)
and [17TRACK API v2.4](https://api.17track.net/en/doc).

## Staged routes and exact-head protected rehearsal

The branch now includes authenticated standalone Express setup (`/sell/ordinary`),
versioned acceptance, listing management, the one-pair inventory reservation and
platform Checkout, separate signed Connect and Checkout webhook listeners, the
private shipment registration boundary and the at-most-once transfer claim.
The carrier handler rechecks the exact Stripe charge, dispute state, seller and
order before executing the source-charge-linked net transfer. The Buyer Orders
page has no return-URL paid shortcut. Existing auction and Official Drops flags
and provider handlers are unchanged. No migrations have been applied remotely.

Both environments are off by default. Do not enable the live value during this
review. Sandbox requires the isolated SoldKicks database, exact review branch,
dedicated Stripe Sandbox platform key, distinct platform and Connect signing
secrets and a scoped registrar token. The prior enrollment-only API key is
not sufficient; leave it as-is. Configure ingress without exposing Preview
pages or bypass credentials. Use separate test-only carrier data and key; do
not simulate a live 17TRACK pickup or register fake shipments with the live
carrier provider. A locally signed carrier fixture validates the app contract
but is not proof that 17TRACK delivered a real carrier scan.

1. Build an authenticated exact-head Preview only after cost approval and
   readiness review. Apply the migration to the isolated Sandbox, verify RLS,
   and prove the required permissions of the dedicated test credential. Keep
   Preview deployment protection on.
2. Complete ordinary registration and current terms acceptance, finish Stripe
   Express with Sandbox data, and deliver signed `account.updated`. Publish a
   one-pair Buy Now listing with a photo, edit price and size, then remove an
   unsold fixture. Create a second fixture and use two ordinary buyers to
   demonstrate that only one buyer can reserve it during checkout.
3. Pay via test-card Checkout. Verify one persisted paid order from the signed
   platform webhook, no early seller credit, and stock sold exactly once.
   Verify cancellation/expiry, wrong-signature and wrong-mode cases and no
   early credit on a buyer return page refresh.
4. Bind the test shipment with the isolated registrar. A label-only event,
   wrong order, reused tracking number, false signature and old scan must
   leave funds held. After the matching signed pickup, confirm one Stripe
   transfer with the expected 7% fee split. Replay and race delivery and verify
   the provider ledger shows exactly one transfer. A no-retry transfer claim
   may require staff reconciliation if the provider write is uncertain.
5. Confirm signed refunds and disputes block releases. A refund or dispute
   after transfer records a hold for review and does not automatically reverse
   funds. Verify reconciliation/reversal in Sandbox and an operational process
   for staff investigation, including a refund that races the transfer.
6. Regress Official Drops and both auction flows with existing fixtures.
   Take the private Preview offline after evidence is captured. Before
   separate final merge approval, confirm real trusted label registration and
   carrier delivery/quotas, applicable tax treatment, payment permissions and
   rollback, including reconciliation of existing orders when new intake stops.

## Direct Charges supersede the original separate-transfer rehearsal

Accounts v2 Express uses Stripe-managed pricing and connected-account negative
balance liability (API 2026-11-18.endive). Only the ordinary lane uses this
configuration. Use a dedicated Sandbox key with Accounts v2 Merchant read/write,
Account Links v2 write and connected Checkout/PaymentIntent/Charge access;
the ordinary lane does not need Transfers write. Confirm the scope on the
correct SoldKicks Sandbox before using the approved Preview build.

Set up dedicated connected-account snapshot events for completed/expired Checkout,
refunds and disputes, plus a separate thin destination for Accounts v2 merchant
capabilities and requirements. Never repurpose existing auction or Official
Drops endpoints. Use the deployment URL and provider-supported protected ingress.

Repeat seller onboarding as a fresh ordinary test seller or explicitly reaccept
the new agreement for an unbound test fixture. Verify Stripe assigned the expected
responsibilities, then create/edit/remove one listing and buy another from a
separate test buyer. Confirm matching seller-scoped Checkout, payment and 7%
application fee in Stripe, and one paid order/sold pair after repeat delivery.
Verify event source, shipping data, inventory isolation and unrelated lanes.
Replay a signed 17TRACK fixture; it should record pickup but not move money.
Confirm the refund/dispute review flow and cleanup temporary test ingress.
Do not apply production migrations or flags before these checks pass.
