# Independent Buy Now release gate

**Decision:** Keep real-money independent Buy Now closed. The live room pin is a presentation feature, not purchase or payout authorization. Existing auction settlement, Official Drops, and seller Stripe account settings are out of scope.

## What is verified

- The legacy independent checkout path sends funds as a destination charge and is denied in Production; it is not a carrier-gated payment path.
- A direct charge belongs to the seller's Stripe account. A manual payout schedule does not itself prevent the seller from making a manual payout; do not use a schedule as an order-level funds hold. Stripe documents that restricting seller-initiated payouts requires contacting Stripe for full payout control: <https://docs.stripe.com/connect/platform-controls-for-stripe-dashboard-accounts#control-payout-timing>.
- The existing Sandbox worker demonstrates a platform charge and separate, order-linked transfer once signed carrier evidence is present. It is not authorized for live money. Stripe's documentation states that separate charges and transfers debit the platform's balance for fees, refunds, and chargebacks: <https://docs.stripe.com/connect/separate-charges-and-transfers?platform=web&integration=checkout&ui=stripe-hosted>.
- The available 17TRACK signing and quota code is Preview-only. A tracking number, label creation, seller status change, or unsigned event is not carrier acceptance.

## Minimum viable release paths

1. **Keep direct charges:** Stripe must confirm for the actual connected-account configuration that sellers cannot initiate early withdrawals. Verify scope, instant and manual payout restrictions, eligibility changes, and a per-order held balance. An account-level schedule alone cannot prove that a specific order's funds remain held. Do not modify existing payout settings as a workaround.
2. **Use a separate charges and transfers lane for independent Buy Now only:** explicitly approve the funds flow and its fees, refunds, and chargeback implications first. Retain the 7% marketplace fee, check seller eligibility, lock the exact item and shipping, and settle the signed payment to one buyer-scoped order. No seller transfer before a matching accepted shipment. Use a single idempotent transfer against the exact source charge, reconcile cancellations/refunds/disputes and transfer reversals, and retain the fixed-price stock lock until the terminal payment state is known. Existing live auctions and Official Drops are unchanged.

Do not use card authorization until shipment as a silent substitute: the buyer could see a hold and it can expire before capture. Do not market the hold as escrow. No new fees, migrations, Stripe account settings, or live provider permissions are implied by this note.

## End-to-end evidence required

- Isolated Stripe Sandbox: competing buyers for one listing, one reservation and one signed paid order, no transfer for label-only/mismatched/stale/canceled or refunded shipments, one transfer after authenticated acceptance, correct seller/amount/7% fee, duplicate suppression, and refund/dispute race protection.
- Verify the carrier protocol and hard quota, including fail-closed behavior if the provider is disconnected or over quota. Do not send any synthetic acceptance signal to the live provider.
- Verify the approved live provider configuration read-only. Then enable independent checkout behind its own gate; never change the global payment mode or use a real card just to prove deployment.
