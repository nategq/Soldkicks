# Protected Preview: room merchandise, no payments

This is UI and stock-visibility QA only. It does not test or enable live or Sandbox Checkout. It does not add a provider, Stripe credential, production settlement object, broadcast, or paid order.

## Before installation

1. Use the existing isolated Supabase project `uorfkmptxsgwdkezacyc` and the protected generated deployment URL of the exact Batch 2 commit on the existing `soldkicks-open-seller-auctions` QA branch. Confirm the current Vercel environment supplies the existing strict Sandbox gates. Do not loosen the branch, project, origin or test-mode checks.
2. Use one dedicated synthetic **public** Sandbox room row belonging to an existing test host attested in `soldkicks_auction_multi_test.historical_seller_attestation`. This private Preview fixture should have no legacy auction pin, active Stream call, or live customers. Use separate synthetic listings owned by that same test host, e.g. two `live_auction` items in `queued` state and a standalone `buy_now` item in `active` state. Use approved fixture photos, fake shoe data and a retail amount only on the listing meant to exercise it. Do not repurpose existing auction rounds, lots or orders.
3. Verify the existing immutable Sandbox auction scope is bound to the exact generated hostname. Use its established authorized rebinding procedure if necessary. Do not apply the Production merchandise migration in this Sandbox.
4. From the trusted Sandbox SQL runner place the following session-local settings **inside** the candidate's transaction immediately after `begin;`, inserting only the approved synthetic room UUID and exact generated origin values:
   - `soldkicks.merch_sandbox_install_scope = 'uorfkmptxsgwdkezacyc:room-merch-presentation-only-v1'`
   - `soldkicks.merch_sandbox_room = '<approved test room UUID>'`
   - `soldkicks.merch_sandbox_origin = '<exact protected generated https origin>'`
5. Apply `supabase/release-candidates/auction-multi-seller-sandbox/105-live-room-merch-presentation.sql`. It refuses any database with the production auction namespace, any non-historical fixture host, any different scope or origin, and any open auction pin on the fixture. It creates no checkout code and exposes only the service-role RPCs. The fixture room and owner are pinned privately; the app cannot change the scope.

## Hosted acceptance

Set `SOLDKICKS_LIVE_ROOM_MERCH=enabled` for the protected QA branch only. On its exact generated origin visit `/live/merch-verification/<fixture UUID>` in the existing test host's signed-in browser and in a separate viewer session under Vercel protection. This page uses the actual merchandising components, scoped to the one fixture and to the currently bound canonical Sandbox origin. It does not mount Stream video, Auction Start or Stripe.

- With the fixture room in `preparing`, only the owner can see and use the Up Next selector. Guest and unrelated rooms return not found. Add and reorder two queued items. The fixed-price selector is not available. Confirm the existing auction pin remains unmodified.
- Set only the synthetic fixture room to `live` via the trusted Sandbox fixture runner (not the broadcasting endpoint). The viewer sees both cards in order, size/condition and present retail, but no fixed-price card, price or checkout control. No Buy Now checkout button, request or Stripe tab should appear. Host selectors are not returned to viewers.
- Remove and reorder using host controls. Confirm the viewer updates and cannot mutate the queue. Confirm the HTTP endpoint rejects legacy pin writes. Run local fixtures for active reservation, sold/moderated stock filtering and production guard checks instead of creating or charging a provider record.
- End only the synthetic fixture room after the checks. Verify both page and merch RPC fail closed for that room, and retain layout/SQL evidence without PII, credentials or URLs carrying bypass data. No rollout or Production setting is authorized by this fixture.

If a new synthetic room is needed later, do not edit the scope by API or point to a public customer room. Review and apply an explicitly scoped Sandbox fixture rebind separately.
