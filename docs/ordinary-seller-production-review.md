# Ordinary seller production release review

**Review only. Independent live enrollment, checkout and seller payouts remain off.**
This branch ports the photo-selection and publish-feedback changes from
`soldkicks/ordinary-photo-review` to the existing fixed-price UI. It does not merge
or repurpose the Sandbox workspace. The review branch does not auto-deploy.
No Stripe routes, credentials, webhook destinations, database policies, auction
settings, Official Drops, or bidding workflows are changed.

## Approved payment model and remaining release gate

The owner approved Stripe-hosted onboarding with the Express Dashboard and
platform destination charges, retaining the 7% SoldKicks marketplace fee. The
Seller Agreement and FAQ distinguish the seller’s contractual responsibility to
SoldKicks from Stripe debiting the platform for destination-charge refunds,
disputes and applicable fees. Transfer reversals are limited by Stripe; a
seller’s consent does not guarantee recovery or waive buyer rights. Review the
seller terms and record acceptance of their version before first live enrollment.

A destination charge credits the connected Stripe balance at capture. The
carrier gate must therefore control **bank/card payouts**, not claim the
destination transfer itself is delayed. Keep live independent checkout off until
Stripe confirms and we demonstrate control of automatic, seller-initiated manual,
and Instant Payouts for the actual Express configuration. An app-only hold or
manual payout schedule alone is not sufficient. Pay out only the eligible net
amount for the verified order, without making unrelated unshipped amounts
available to withdraw. If the approved configuration cannot enforce this, stop
and request a separate decision on an alternative funds flow; do not substitute
one silently.

References: [Stripe destination charges](https://docs.stripe.com/connect/destination-charges?platform=web&ui=stripe-hosted),
[Manual payouts](https://docs.stripe.com/connect/manual-payouts),
[Instant Payouts](https://docs.stripe.com/connect/instant-payouts).

## Before authorizing cutover

1. Verify the exact live SoldKicks platform, eligible U.S. Express account
   configuration and Stripe confirmation of all three payout controls. Rehearse
   two paid orders for one seller: scanning order A must not let the seller
   withdraw any amount for unscanned order B, even through Express. Check
   configuration drift fails closed. Keep independent checkout and payout
   release off if any control cannot be demonstrated.
2. Add a separate default-off ordinary enrollment capability. Require a signed-in,
   email-verified, non-anonymous, non-restricted seller. Bind one account to one
   seller and the exact live platform, model and country; never adopt auction,
   pilot, legacy or test accounts. Use Stripe-hosted links and a short-lived,
   one-use signed return. A return only triggers a scoped Stripe read; it never
   marks a seller verified on its own.
3. In an isolated test environment, validate account creation/resume, missing and
   revoked requirements, wrong identity, duplicate enrollment, expired links,
   signed `account.updated` and the production-equivalent seller listing gates.
   Test both listing choices for an ordinary account, including owned photo,
   price and size, edit/removal, guest storefront and eligible homepage exposure.
   Ensure fixed price never opens a bid and an auction-only role grants no ordinary
   posting rights.
4. Keep the approved charge lane separate. Test one inventory reservation under
   competing buyers, USD and exact seller binding, an exact 7% fee calculated
   server-side, one order per paid session, and safe reconciliation of expiry,
   declines, cancellation, refunds, disputes and event replays. Validate signed
   `checkout.session.completed` against the stored account, order, session ID,
   amount, currency and mode plus authoritative paid status. Test the proper
   event scope: Connect signing secret and bound account for account.updated;
   separate platform signing secret and platform-created session for
   checkout.session.completed. Test transfer reversals, insufficient balance,
   and partial refunds; do not report seller recovery when Stripe rejects it.
   Reject wrong signatures, wrong accounts and test events on the live endpoint.
5. Verify that carrier evidence is authenticated, fresh and bound to the correct
   order. Labels and tracking numbers alone release nothing. Test quota/service
   failures, no early release on mismatches or refunds, one release after verified
   acceptance, duplicate suppression and dispute/refund races. Confirm buyer and
   seller see only their authorized order, receipt and shipping data.
6. Run regression tests for Official Drops, storefront bids and Live Room
   Auctions without changing their configuration. Run mobile and desktop
   end-to-end tests, exact-head CI and the rollback drill. Get separate approval
   for any paid Preview or live activation. Enable narrowly and separately with
   monitoring; on an issue disable new onboarding/checkout/release while leaving
   signed webhook reconciliation running. No real-card rehearsal or DNS switch
   is needed to review this draft.
