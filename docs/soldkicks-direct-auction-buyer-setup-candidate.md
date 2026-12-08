# Private buyer card consent candidate

This unmounted adapter creates only Stripe Checkout Setup Sessions (no purchase or hold) for an authenticated, explicitly invited buyer in one exact private host preparation. It stores zero card details, only provider references and the consent boundary. The room success and cancel URLs carry no session ID or authorization. Verification reads the already-bound Session from the same connected seller; completed Checkout, successful off-session SetupIntent, consent and room metadata, matching buyer Customer, attached card and mode must all match.

The service-role-only LIVE SQL depends on the separate host-preparations table. Every write locks the same host row first; a changed actor, expired preparation, different Buyer Customer, second Checkout session, or test-mode session is denied. An expired unbound attempt needs reconciliation. PGlite validates the table and functions against a disposable host schema. Sandbox must use isolated storage; the included native fixture cannot activate a hosted lane.

Still required: server composition and route auth, proof of Customer creation/ownership on that exact connected seller, private verified shipping and order integration, real API/webhook evidence, and named pilot readiness/authorization. Do not use production routing, provider keys, or SQL in rehearsal.
