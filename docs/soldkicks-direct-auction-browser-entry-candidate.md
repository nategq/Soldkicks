# Private direct-auction app entry (dormant)

The actual Next GET/POST app route responds 404 no-store without authentication,
database, or provider calls. No environment switch, including Vercel Preview
configuration, changes this. Studio and Viewer retain their compile-time-off
shared direct-auction panel. The browser can never call the scheduler. Fixture
tests exercise the authenticated boundary separately and make no provider calls.

A future trusted composition must inject a verified Supabase viewer, a private
exact-room/round and actor projection, and action-specific authorization before
side effects. Private host reads must prove the exact invited pilot seller
binding and provider eligibility, not legacy marketplace profile attributes. A
buyer must be invited to the exact preparation and not restricted. Use
`soldkicks_auction_pilot_host` through the host adapter and the buyer setup
adapter's reserve/get/bind/mark RPCs. For shipping, derive consent from the exact
authenticated buyer preparation in service code and call
`soldkicks_auction_save_buyer_shipping(p_room,p_round,p_buyer,p_consent,p_address)`.
Neither consent IDs, server-derived payment identities nor stored addresses
should be returned to the browser. Mutations must retain SQL-side locks, role
checks, invitation checks, and immutable shipping proof before charge.

This patch prepares countdown start/cancel, card consent/verification and stable
bid retry UI. Host preparation UI, shipping form, approved seller-scoped Stripe
Customer and payment ports, and hosted exact-build verification remain required.

## Dedicated hosted rehearsal composition

The Next composition accepts an already-verified dedicated Preview scope and a
separate Sandbox transport for room access, host, bid, setup, and verify. It
binds callers to their confirmed synthetic Supabase session and exact three test
profiles. Scope proof is per request, before any hosted eligibility/projection
or effect. Three service-only RPCs in the **isolated test project** are expected:
`soldkicks_auction_preview_assert_scope(p_host,p_account,p_buyers)` (return
`{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'}`),
`soldkicks_auction_preview_read_actor_view(p_room,p_actor,p_host,p_account)`
and `soldkicks_auction_preview_save_actor_shipping(p_room,p_actor,p_host,p_account,p_round,p_address)`.
The latter uses the same narrow canonical response contract, never returns an
address, and must lock the already verified buyer consent. There is deliberately
no fallback to similarly named live-only procedures. The Next route remains
disconnected pending the published test schema, connected test seller and
provider payment path. Hosted scope alone cannot turn it on.
