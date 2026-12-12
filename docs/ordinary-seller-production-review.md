# Ordinary seller production release review

**Review only. Independent live enrollment, checkout and seller payouts remain off.**
This branch ports the photo-selection and publish-feedback changes from
`soldkicks/ordinary-photo-review` to the existing fixed-price UI. It does not merge
or repurpose the Sandbox workspace. The review branch does not auto-deploy.
No Stripe routes, credentials, webhook destinations, database policies, auction
settings, Official Drops, or bidding workflows are changed.

## Payment model decision before implementation

- Keep the existing no-new-liability requirement: use hosted seller onboarding
  with full Stripe Dashboard access, seller-paid processing fees, Stripe responsible
  for eligible connected-account negative balances, and direct charges on that
  seller account, subject to Stripe confirming the actual platform configuration.
  Continue charging the 7% application fee on the agreed merchandise subtotal.
- A connected account with the Express Dashboard and a destination charge is a
  different model. The charge is made on SoldKicks; Stripe debits SoldKicks for
  refunds, disputes and relevant fees. Attempting a transfer reversal does not
  guarantee recovery. The destination transfer also happens at capture, not at
  carrier acceptance. Do not use a payout schedule alone as proof that these funds
  cannot be withdrawn early. This route requires a recorded owner decision on
  liability and verified payout controls; it is not enabled or implemented here.
- If the owner intentionally accepts platform liability and wants funds released
  only after carrier acceptance, compare a separate charges-and-transfers lane
  with Stripe-confirmed payout controls. That lane is not a guarantee of escrow,
  and it is not interchangeable with an immediate destination charge.
- Keep the existing global Stripe mode and separate Official Drops/live auction
  routing. Disabling any ordinary feature must not disable existing reads or
  reconciliation of previously issued transactions.

References: [Stripe charge patterns](https://docs.stripe.com/connect/charges),
[Connected account liability](https://docs.stripe.com/connect/risk-management),
[Controls for Stripe Dashboard accounts](https://docs.stripe.com/connect/platform-controls-for-stripe-dashboard-accounts#control-payout-timing).

## Before authorizing cutover

1. Confirm the approved platform, seller country (US first), dashboard/fee/loss
   responsibilities, exact charge type, and whether manual, instant and automatic
   payouts can be restricted through verified carrier acceptance. Record the owner
   decision and signed provider evidence. If order-level safeguards cannot be
   demonstrated, keep independent checkout and payout release off.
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
   platform-vs-connected event scope for the selected payment pattern; reject
   wrong signatures, wrong accounts and test events on the live destination.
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
