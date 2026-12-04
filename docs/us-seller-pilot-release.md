# Independent US seller payment pilot (not enabled)

Production remains in marketplace test mode. Do not flip global
`STRIPE_MODE` or use the legacy destination-charge route, which routes funds
at capture instead of waiting for carrier evidence. The production build
rejects that cutover. Official Drops uses its separate live account path.

## Recipient preflight (read-only)

Select one independent US seller and confirm their SoldKicks profile matches
their explicitly enrolled live Connect recipient. In an authorized secret
environment with `STRIPE_LIVE_SECRET_KEY` securely injected, set
`SOLDKICKS_STRIPE_PLATFORM_ACCOUNT` and `SOLDKICKS_PILOT_SELLER_ACCOUNT` to the
approved platform and recipient IDs and run
`node scripts/stripe-us-seller-pilot-check.mjs` (Node 24). It only reads the
platform identity, its connected account list, and the selected account's
payout schedule. Output is a status only. Do not use it to change a schedule
or infer Connect approval. No checkout, charge, transfer, or payout is created.

## Before trial activation

1. Confirm written Stripe clearance for the US platform-collected flow and
   its payout timing. Record the one approved storefront and recipient.
2. Add a separate, disabled-by-default server path for that seller's own
   fixed-price USD listings only. Separate live and test Stripe identities
   and order provenance, check account ownership and eligibility, and use
   hosted card entry rather than borrowing saved Sandbox cards.
3. Use a platform charge with an order-bound, idempotent separate transfer
   after fulfillment eligibility. Snapshot the 7% fee calculation before
   checkout. Re-check payment, refunds, disputes and recipient readiness just
   before releasing; listen for verified live events without routing them
   into test or Official order mutations.
4. Connect an approved carrier account. Bind registered shipment identifiers
   to the order and verify the provider's origin. Require carrier acceptance
   followed by delivery and expiry of the configured grace period. Labels,
   seller-entered status, missing scans, mismatched shipments, returns and
   disputes cannot trigger a release. Stripe transfer into a connected balance
   is separate from its bank payout. Verify the approved bank payout policy.
5. In a Stripe Sandbox, exercise decline, success, duplicate and delayed
   webhook, partial refund, dispute, carrier label vs two scans, grace,
   release retries, and correct 7% allocation in the ledger. Smoke-test
   Official Drops unchanged and guest browsing on phone and desktop. Verify
   receipts via a controlled inbox. Do not use a real card for QA.

Keep Storefront Bids, Live Room Auctions, multi-party dropship splits and
international sellers closed to live payment until separately verified. On
rollback, turn off new checkout admission without disabling webhook or
reconciliation for any previously paid order.
