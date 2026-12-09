# Independent multi-seller signed terminal candidate

Install order for a future reviewed release: existing independent
enrollment/admission, live writer, then this candidate. The live attestation
function remains hard-null. Do not enable or apply on the assumption that
merging this SQL proves a hosted payment or permits real money movement.

The service-only terminal RPC accepts only the app’s verified connected
Stripe evidence. It pins the original Intent, winning claim, event identity,
seller and shipping evidence. A paid disposition inserts one order and marks
only the exact reserved listing sold in the same transaction. A private
transient permit enables the exact order/listing writes and cannot survive
commit. The sold reservation remains a tombstone; there is no public room-pin
change. Late moderation or a trade restriction records a private quarantine
without shipment. A signed zero-capture event keeps stock fenced rather than
relisting it. A replay can add only a previously unseen equivalent event;
it cannot write another order, retry a charge, or change the outcome.

No automatic refund, email, or stock unlock is implemented. Explicit review
and a separate safe release path are still required for the zero-capture
case, no-bid close, and moderation quarantine. The private receipt and review
ports which exist for the earlier canonical pilot ledger do not automatically
see this separate new ledger. Implement and verify corresponding buyer/seller
views, receipts, incident alerting and supervision before enabling bidding.

Use isolated PostgreSQL and actual hosted Sandbox provider verification on
the exact app release. The local fixture uses synthetic signed-input evidence
and a local-only attestation replacement; does not create provider activity.
Also verify live DB trigger/lock ordering and actual Stripe account and
webhook signing scopes with real-money admissions closed.
