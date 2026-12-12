# Ordinary seller production release review

**Review only. Independent live enrollment, checkout and seller payouts remain off.**
This branch ports the photo-selection and publish-feedback changes from
`soldkicks/ordinary-photo-review` to the existing fixed-price UI. It does not merge
or repurpose the Sandbox workspace. The review branch does not auto-deploy.
No Stripe routes, credentials, webhook destinations, database policies, auction
settings, Official Drops, or bidding workflows are changed.

## Selected model: Stripe separate charges and transfers

Checkout creates a platform charge and does not automatically credit the seller.
After verified carrier pickup, SoldKicks can transfer that order’s net share to
the connected Express account, retaining the existing 7% fee. The connected
account's standard payout schedule applies only after that transfer; custom
Express payout locks are not required for this flow. Stripe still debits the
platform for refunds and disputes. A reversal can fail, and a platform refund
does not automatically reverse a separate transfer. Do not describe this as escrow.

### Included in this draft

- Express account request and readiness criteria for ordinary U.S. recipients.
- Checkout request and paid order matching for the platform-side charge with
  no automatic transfer. Strict launch fixture: one pair, price includes
  shipping; tax and any additional charges need an approved calculation.
- Validation of raw signed 17TRACK pickup for the exact registered tracking
  number, carrier and server-generated registration tag, after registration and
  payment. Label creation and generic transit statuses do not qualify.
- A deterministic transfer plan with one source charge, 7% fee, and rechecks
  of seller eligibility and Stripe refund/dispute status. It does not send money.
- Local tests exercise code and fake provider responses, not provider Sandbox.

### Still required before final merge approval

1. Wire the ordinary Express lane to authenticated routes and a service-only,
   isolated seller binding. Reject auction/legacy/test accounts, wrong mode and
   wrong platform; use dedicated webhook scope. Record the accepted Seller
   Agreement version. Do not flip the global Stripe mode.
2. Add a durable stock reservation (one SKU, one buyer), Checkout/PaymentIntent
   binding, signed platform and Connect webhooks, event deduplication and
   verified expiry recovery. Confirm shipping, applicable tax treatment and
   the live platform’s separate-charge eligibility and permissions using
   read-only checks. Require U.S. seller and buyer shipping.
3. Pin a unique tracking number/carrier and an unguessable provider tag to the
   paid order at trusted registration; no user-controlled tag or arbitrary
   reassignment. Confirm actual live carrier/plan identifiers, supported scan
   fields and quota with an authorized provider response. Persist raw-provider
   evidence securely (no customer address in logs), deduplicate and reject
   later exceptions. Never accept the same shipment for two paid orders.
4. Bind execution to a durable order lock and immutable transfer parameters.
   Record attempt and receipt, suppress concurrent duplicates and stop before
   Stripe can prune the idempotency key; reconcile ambiguous responses. Add
   refund, transfer reversal and dispute reconciliation, including a refund
   that races the transfer. Prove through Stripe Sandbox: signed payment with
   no seller credit; negative carrier cases; exactly one net transfer after
   verified pickup; two orders, only the matched one released; partial/full
   refunds, disputes and failed recovery. Never test with real cards.
5. In a protected exact-head Sandbox, exercise normal customer/seller account
   signup, posting, editing and removing an ordinary listing, ordinary checkout
   and settlement. Regress Official Drops, Open for Bids and Live Room Auctions
   without changing settings. Independently review terms, migrations, exact-head
   CI, read-only live preflight and rollback. Verify that the platform’s existing payout schedule leaves
   sufficient balance for delayed seller transfers and customer refunds without
   changing Official Drops or auction payouts. Keep the independent payment gate
   off until all checks pass and owner gives final merge approval.

References: [Stripe separate charges and transfers](https://docs.stripe.com/connect/separate-charges-and-transfers)
and [17TRACK API v2.4](https://api.17track.net/en/doc).
