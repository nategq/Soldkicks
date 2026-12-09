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
The prior `…nAxcaz` Sandbox test merchant is excluded: it belongs to another
single-seller rehearsal/profile, not the requested first multi-seller profile.
The known live platform and merchant are likewise excluded. Do not change
the checks to reuse any of those accounts or enroll a conflicting profile.

Install creates no roster entries. Attestation returns nothing until exactly
two distinct, independently verified Sandbox merchant bindings are approved
and privately loaded by an authorized DB operator. Do not enroll an absent
Auth identity, fabricate a KYC result, or infer the account/profile link from
an environment value alone. Buyer/host setup and entry proofs likewise require
their reviewed signed-in Sandbox adapters and genuine provider proof. The
fixture can invoke kernels as DB owner; that is not a hosted setup path.

The transport names map to the private exact room/round and claim read,
acquisition, durable provider reservation/Intent binding, same-card 3DS lease,
and signed terminal commit. No independent refund grant or production SQL
uses these ports. The local fixture uses two synthetic merchants, no real
payment and no hosted Stripe, and demonstrates a test-only paid order on the
correct seller, zero capture on the other, and duplicate terminal replay.
