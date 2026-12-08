# Paid auction readiness follow-up (dormant)

PR #150 is deployed with bidding off. Production migration `20261208175438` installed only the empty private claims foundation. This follow-up does not activate bidding, schedule settlement, register a provider destination, or change an existing key or webhook.

## Why this follow-up exists

The normal two-buyer flow passed in isolated PostgreSQL using reconstructed production columns, constraints, and legacy trigger definitions. In the same environment, moderating the listing after intent binding caused a captured payment to fail order creation and lose its local terminal-event record on each retry. The proposed quarantine keeps the signed payment evidence and inventory reservation, creates no order or notices, and prevents relisting or payment mutations. An authenticated operator must be able to see and resolve this condition safely before launch. Do not remove the moderation guard or apply the follow-on SQL in isolation.

## Preflight (no charges)

The optional production-only `/api/internal/auction-live-verify` defaults to off. It has separate read-only account, bearer, and signing credentials. GET verifies the exact consented pilot binding and Stripe's live platform and connected-account capabilities; POST with the dedicated signer verifies an exact seller event without calling settlement. See `soldkicks-auction-production-worker-runbook.md` for the separate production settlement route and rollback. Never use a verification endpoint as the settlement destination. Local signatures are fixture evidence, not proof of hosted Stripe delivery.

## Blocking production work

- Review acceptance and exact production migration order plus the quarantine candidate together. Keep the legacy bid pause on. Register no live scheduler until an audited dispatch and rollback procedure is ready.
- Add restricted operator visibility and alerts for captured-but-unfulfilled payments, with an exact seller-scoped refund/reconciliation procedure and an audit trail. An acknowledgment to Stripe is not a buyer shipment or refund confirmation.
- Wire the production signed settlement destination and verify delivery and routing for the approved seller with paid bidding disabled. Prove safe duplicate, moderation, authentication and definitive failure dispositions without creating unauthorized live charges.
- Verify host and viewer video/chat in an authorized production room. A public room directory with no ongoing broadcasts is not an end-to-end media check.
