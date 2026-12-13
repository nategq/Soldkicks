# Phase 0: payment path, implementation, and economics

This is a decision document, not a recommendation to open checkout or change
Stripe settings. No SoldKicks account-specific pricing has been confirmed.
The protected Buy Now Preview accepted a new $20 fixture with a photo; that by
itself is not payment or shipping proof.

## US card illustration, per completed sneaker sale

Assumptions: USD, 7% of the price, 2.9% + $0.30 published starting domestic
card rate, no tax or separately charged shipping, ordinary whole-cent rounding,
no refunds/disputes/reserves. Direct assumes Stripe bills the connected seller
for processing and the applicable Stripe-handles-pricing option adds no
platform Connect fees. Separate assumes SoldKicks pays card processing and
transfers 93% only after qualified pickup; no new seller fee is assumed.

| Sale | 7% | Card processing | Direct seller net | Separate seller transfer | Separate SoldKicks net before Connect extras | Separate example after Connect extras* |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| $50 | $3.50 | $1.75 | $44.75 | $46.50 | $1.75 | -$0.62 |
| $100 | $7.00 | $3.20 | $89.80 | $93.00 | $3.80 | $1.32 |
| $250 | $17.50 | $7.55 | $224.95 | $232.50 | $9.95 | $7.12 |
| $500 | $35.00 | $14.80 | $450.20 | $465.00 | $20.20 | $16.79 |
| $1,000 | $70.00 | $29.30 | $900.70 | $930.00 | $40.70 | $36.12 |

Direct SoldKicks gross proceeds are the 7% column under these assumptions,
not profit. *For a sensitivity example, subtract one $2 active-seller month
and one 0.25% + $0.25 bank payout using the seller transfer as its amount,
assigning the entire month fee to that one order. Actual monthly bundling,
payout mix, network/card fees, refunded processing fees, dispute costs, reserves,
and contractual rates can change the result. These are not account terms.

Official sources: [Stripe processing pricing](https://stripe.com/pricing),
[Connect pricing](https://stripe.com/connect/pricing),
[charge ownership, fees and liability](https://docs.stripe.com/connect/charges),
[manual payouts](https://docs.stripe.com/connect/manual-payouts).

## What can be kept, and what must change

| Area | Both architectures | Direct Charges | Separate Charges and Transfers |
| --- | --- | --- | --- |
| Seller and buyers | Keep storefront, listing form, 49-state address screen, trusted shipment binding, order views, receipt navigation and terms UI. Preserve verified buyer identity and winner-only consent. | Preserve connected merchant account and direct consent if current configuration permits exclusive withdrawals. | Confirm eligibility/capabilities of existing seller accounts; preserve login and UI but update terms, merchant-of-record disclosures, receipt details and buyer payment consent to match platform-owned charges. |
| Data | Reuse ordinary_buy_now_sellers, ordinary_buy_now_orders, inventory reservation and immutable shipping; reuse verified bid/round evidence patterns. Add private consent and unique attempt records for new ordinary auction lanes. Existing unrelated tables and grants stay intact. | Keep direct checkout and connected-scope webhooks; add durable per-order allocations and provider reconciliation. Under an exclusive lock, reserve only eligible amounts against actual available balance. Freeze on disputes and resolve timeout/unknown attempts before retry. | Use a separate platform-scope charge/event path and link each charge, order, and eventual transfer. Use unique same-order transfer creation, charge-source linkage where applicable, signed and reconciled release, and refund/transfer reversals; don't reuse revoked legacy transfer RPCs. |
| Release and risk | Require exact paid order, its registered carrier/tracking tag, signed pickup, no active hold, and a durable idempotency claim. Keep held, canceled and mismatched records unreleasable. | Prove no seller standard/instant payout, automatic payout or schedule override can take unpaid-to-seller order proceeds. Stripe's payout API draws from account balance, not a specific charge, so prove pooled-funds behavior with an unpicked sibling, chargeback, insufficient funds and retry. No exclusive control means no launch under Direct. | No seller balance credit for that order before the transfer. SoldKicks bears platform processing fees/refund/dispute exposure and may be unable to recover seller proceeds after transfer. Set operating reserves and reconcile failed reversals; confirm actual Stripe terms before approval. |
| Auctions | Keep existing rules/timers, Official Drops separation, and who wins. New Sandbox-only contracts bind closed outcome, winner, seller, address, exact 7%, and stable attempt keys without calling Stripe. Persist the same anchor when confirmations, schedulers, and signed webhooks race. | Connect-scope test and webhooks; validate exact seller-scoped consent, payment method and original intent before capture. | Platform-scope test and webhooks; require buyer's valid platform/off-session consent or authentication for the winner. Transfer is separately pickup-gated. |
| Reusable tests | Existing $20 Direct test, seller fixture, duplicate signed callback and fee evidence; pinned destination unit/SQL tests; signed 17TRACK transport and order-specific local tests; existing auction and Official Drops non-regressions where unchanged. | Reuse exact unchanged checkout and webhook evidence, not payout evidence. Test the current hosted shipping route, connected binding, actual 7%, operational refunds, and order-scoped withdrawal rules. | Prior Direct processing is not evidence for platform charge, transfer, balance or reversal. Run protected exact-head end-to-end tests on the new flow. |

Never turn on checkout to manufacture evidence. Resolve the hosted buyer
callback, then test the current protected shipping flow with a valid test card
and exact allow/deny addresses. Bring the buyer and seller consent and payout
decision back for review before a material architecture change.
