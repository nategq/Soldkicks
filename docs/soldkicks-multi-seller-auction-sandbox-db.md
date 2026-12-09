# Separate multi-seller auction Sandbox database

`node scripts/soldkicks-compose-multi-seller-auction-sandbox.mjs` emits reviewed
SQL only. It does not connect to a project or register accounts. Manually
verify the connection is the existing dedicated SoldKicks Sandbox
`uorfkmptxsgwdkezacyc` before any later approved install. Set
`soldkicks.multi_seller_sandbox_install_scope` and the exact dedicated Vercel
Preview origin as documented in the SQL. These session settings are not
substitutes for verifying the real project and environment.

The namespace `soldkicks_auction_multi_test` and service-only PostgREST RPC
prefix `soldkicks_auction_multi_test_` never touch the existing single-seller
Preview or production schema. The exact Sandbox Stripe platform is pinned.
The known live platform and merchant are excluded. The existing `…nAxcaz`
test merchant may enter only via the exact dedicated host's authenticated
Sandbox attestation. The adapter rereads its unchanged profile binding and
checks the actual Sandbox account, the provider profile and admission marker,
and eligible full-Dashboard card and transfer capabilities. It records the
exact pair without rebinding it. The second merchant must independently
match its dedicated Sandbox profile; do not repoint a merchant already tagged
to any other profile.

Install creates no roster entries. Settlement attestation returns nothing
until two distinct, independently verified test merchants are approved. Do
not fabricate provider readiness or infer a binding from an environment value.
Buyer/host setup and entry proofs likewise require
their reviewed signed-in Sandbox adapters and genuine provider proof. The
fixture can invoke kernels as DB owner; that is not a hosted setup path.

The transport names map to the private exact room/round and claim read,
acquisition, durable provider reservation/Intent binding, same-card 3DS lease,
and signed terminal commit. No independent refund grant or production SQL
uses these ports. The local fixture uses two synthetic merchants, no real
payment and no hosted Stripe, and demonstrates a test-only paid order on the
correct seller, zero capture on the other, and duplicate terminal replay.
