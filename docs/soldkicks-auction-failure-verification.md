# SoldKicks Sandbox auction failure verification

This is compositional validation, not a claim that a published Stripe test card
performs the complete approve-then-decline sequence in a single hosted checkout.
The evidence is Sandbox-only and does not open production bidding or settlement.

| Layer | Observed evidence |
| --- | --- |
| Hosted Preview, actual Stripe test mode | In the protected SoldKicks winner Preview deployment (since disabled), two buyers placed four bids ($10, $11, $12 and $13). Both $10 checks were released; only the $13 winner was charged, with a $0.91 application fee and one order. The actual signed Stripe event returned HTTP 200 duplicate on replay. A separate one-buyer run placed 20 raises after its initial $10 check was canceled; only the final $30 charged with a $2.10 fee, and its order appeared in Buyer Studio. |
| Hosted Preview, actual signed cancellation | A controlled, canceled, unconfirmed Stripe test PaymentIntent exercised the signed failure path. The same live room relisted and no order was created. This was cancellation, not an issuer decline. |
| Actual Stripe provider probes, separate from hosted room flow | Stripe test mode returned `card_declined` / `insufficient_funds` for $10 and $16 probes, and `authentication_required` off-session in a separate probe. These are provider observations, not successful preceding holds on the same cards. |
| Deterministic isolated application/SQL path | Both failure codes are injected only in a test-only provider substitute after the same saved card has passed and released a single $10 authorization. The real route, Stripe SDK test signature verification, room transitions, and order/fulfillment SQL run against disposable PostgreSQL via PGlite; neither Stripe nor Supabase is contacted by these tests. A temporarily uncertain cancellation does not relist or award. Once zero captured funds and final cancellation are visible, the same live room and listing get exactly one replacement round, duplicate signed cancellations do not award, and no order, paid ledger record, or fulfillment notice is created. |

Stripe's [documented test cards](https://docs.stripe.com/testing#authentication-and-setup)
do not provide a reliable documented way to make this exact same saved method pass
an initial off-session authorization then fail at the later off-session charge.
Do not label the evidence above a fully hosted same-card decline test.

Focused deterministic run (from the repo root):

```sh
node --test --test-name-pattern='order-enabled room' tests/seller-direct-auction-winner-charge.test.mjs
```
