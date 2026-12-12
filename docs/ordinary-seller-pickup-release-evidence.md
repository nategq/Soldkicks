# SoldKicks Phase 0: order evidence and payment options

The Sandbox-only read model derives one row per ordinary Buy Now order from
the existing durable payment and tracking records. A pickup recorded for one
order never changes its sibling orders. Refund/dispute or carrier holds take
precedence, and unpinned or mismatched shipping requires review. It returns no
address, tracking number, Stripe identifier or money-movement instruction.
The view always reports `release_authorized = false`; it is not a payout
ledger that can submit or reconcile a payment release. No runtime imports the
candidate and it is not in the migration chain.

The existing signed 17TRACK verifier checks the exact tracking tag, number,
carrier and event time after trusted registration. It does not recover a
pickup that appears only in the history of a later carrier snapshot; those
shipments still require provider readback and review. Reuse previously
verified transport evidence; a genuine matching pickup still needs real
provider evidence. A tracking number or a generated label is not pickup.

| Decision | Direct Charges with Accounts v2 Express | Separate Charges and Transfers |
| --- | --- | --- |
| Funds and fee | Buyer charge credits the seller Stripe balance; 7% application fee goes to SoldKicks. | Buyer charge credits SoldKicks. After verified pickup, transfer the exact seller share and retain the 7% commission. |
| Pickup enforcement | Stripe payouts draw from the connected account balance. A per-order ledger can limit SoldKicks' own payout requests, but is only sufficient if Stripe confirms and Sandbox proves no other withdrawal or schedule path exists. | Order funds aren't credited to the seller before the transfer. A pickup-gated, idempotent order-to-transfer mapping controls the release; seller bank payouts are separate. |
| Fees and risk | Current code requests Stripe as fee and connected-account loss collector; actual pricing and configuration remain to be verified for this account. Refunds generally debit the connected account; dispute fee responsibility depends on the configuration. | SoldKicks' platform balance bears payment fees, refunds and disputes. Reversing a completed transfer is separate from refunding the charge and can fail; budget for disputes, fees and cash reserves. |
| Implementation changes | Keep existing checkout and connected-account event routing. Prove Stripe account controls, then add a per-seller balance reconciliation and exclusive payout writer with durable order claims. | Change checkout/winner charge ownership, merchant/receipt obligations, payment event routing, posting of the fee, transfer/reversal reconciliation, and available balance handling. Confirm compatibility of existing seller accounts and customer payment consent. |
| Reusable under either | Seller verification UI and agreement acceptance flow (revalidate terms), listing UX, inventory reservation, destination screen, signed carrier parser, tracking UI and review queue, existing auction mechanics and release evidence. | Same core application pieces; provider settlement and buyer payment consent changes must be tested independently, especially winner-only off-session charging and 3DS. |

Published US pricing is not a quote for the account. Check actual base
processing, payout, active account, and dispute fees in Stripe, plus how
retained processing fees and reserve exposure affect the 7% margin.
Official references: [charge models](https://docs.stripe.com/connect/charges),
[manual payouts](https://docs.stripe.com/connect/manual-payouts),
[Express controls](https://docs.stripe.com/connect/express-dashboard),
[Connect pricing](https://stripe.com/connect/pricing).

## Acceptance still required before activation

- Complete durable provider-specific release claims and reconciliation with
  exact order / seller / charge binding, provider idempotency and a
  post-timeout readback before retry. A snapshot from this view is not an
  authorization; recheck refunds, disputes and holds atomically on claim.
- On the exact protected build, verify Buyer Checkout for the pinned
  destination, signed Stripe delivery and correct 7%, ordinary storefront
  and Live Room winner-only settlement, and Official Drops non-regression.
- Verify a genuine matching carrier pickup, two concurrent orders for one
  seller, out-of-order/duplicate events, and holds on refunds, disputes and
  canceled or delayed shipments. Verify insufficient-balance and failed
  payout handling, including if funds have already left. No manual payout,
  automatic payout or Instant Payout can release unshipped-order proceeds.
- Obtain approval for any material architecture change and keep checkout
  paused until all required launch evidence is recorded.
