# Stripe sandbox rehearsal (test mode only)

Real transactions stay disabled and all launch gates stay closed. This
runbook proves the direct-charge lanes in a Stripe sandbox with test cards
only. It never uses live keys and never changes production env.

## One command

```sh
npm run stripe:rehearsal -- --dry-run   # plan + guards, no Stripe calls

STRIPE_TEST_SECRET_KEY=sk_test_... \
STRIPE_TEST_SELLER_ACCOUNT=acct_... \
npm run stripe:rehearsal                # full rehearsal, evidence JSON
```

- `STRIPE_TEST_SECRET_KEY`: sandbox secret/restricted key (`sk_test_` /
  `rk_test_`). The script refuses live keys and any `livemode=true` object.
  Never paste the key in chat — set it in your shell or Vercel **Preview**
  env only.
- `STRIPE_TEST_SELLER_ACCOUNT`: sandbox Connect seller (`acct_...`) with
  card payments active. Create it from the sandbox dashboard / test
  onboarding with Stripe test data; `fees_collector=stripe` and
  `losses_collector=stripe` (seller pays Stripe fees and bears losses —
  direct charges keep refunds/disputes/negative balances off the
  sole-proprietor platform).
- Evidence (redacted IDs, amounts, statuses) lands in
  `stripe-rehearsal-evidence.json` (or `--evidence <path>`).

## What it proves

1. Seller read-back (test mode, charges/payouts capability).
2. Buy Now: direct-charge Checkout session created **on the seller
   account** with a 7% `application_fee_amount`, no `transfer_data`;
   unpaid session expired (recovery). Add `--keep-session` to pay the
   hosted page manually with `4242 4242 4242 4242` and watch the
   ordinary checkout-events webhook — hosted card entry has no API.
3. Auction settlement/autopay: buyer card saved on the platform, cloned
   to the seller, winner-only off-session direct charge at 7%.
   Non-winners get no PaymentIntent and are never charged; bidding is
   free with no hold.
4. Five-state feedback: success `paid`, decline `declined`, 3DS
   `needs_action`, pending `processing` (never shown as success),
   `canceled`. Restart/relist is eligible only after a definitive
   failure (`declined` / `needs_action` / `canceled`).
5. Refund on the seller account with `refund_application_fee: true`.
6. Webhook signature verification, including tampered-body rejection.

Amounts are $100.00 with a $7.00 application fee throughout.

## Connector alternative

If the Muse Stripe connector gains a sandbox context
(`list_available_accounts_or_orgs` returning `livemode:false`), the same
scenarios can be run through it with test cards. Until then the connector
exposes only the live account, and no rehearsal may run against it.
