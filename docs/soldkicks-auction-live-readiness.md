# Production auction routing verification (read only)

This workflow is preparation, not authorization to deploy, edit Stripe or Vercel, or create transactions. It does not change existing checkout, live bidding, or webhook destinations.

1. Keep paid admission off, the worker out of live, the settlement webhook out of drain, and the global Stripe mode unchanged. After separate explicit approval, bind only the dedicated verification route to the exact SoldKicks production deployment and existing approved seller profile/account pair. Set the production-only verification opt-in and a unique bearer token.
2. Verify the already-authorized, distinct restricted production credential has Accounts Read only in Stripe before using it as SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY. The prefix alone does not establish permissions. If no suitable key exists, stop rather than create or repurpose credentials.
3. A protected GET to https://soldkicks.com/api/internal/auction-live-verify returns seller_and_platform_verified_read_only only after verifying the exact consented Supabase binding and live Stripe account configuration without writes.
4. Only after separate approval, use a dedicated Workbench snapshot destination for connected-account account.updated events. Do not modify or reuse an existing payment or fulfillment destination. Store its own signer in SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_WEBHOOK_SECRET. Never reuse an existing production signing secret, Sandbox signer, or CLI listener signer.
5. Only resend a preexisting authentic live account.updated delivery for the exact approved seller if Workbench makes it available to the exact dedicated destination. Otherwise wait for a matching genuine event. Do not create a payment, edit the seller record, resend to a settlement endpoint, or replay downloaded content with fabricated headers just to produce proof.
6. Verify Workbench records actual 200 delivery with seller_account_event_route_verified_read_only on the exact live destination. This proves real Stripe delivery and raw signature/routing, not order, payment, or settlement readiness. A synthetic fixture or Stripe CLI test event cannot prove production live delivery. Record commit and time only; do not log credentials, raw payloads or signatures.

Stripe delivery and retries: https://docs.stripe.com/webhooks#event-delivery-behaviors
Connect event routing and modes: https://docs.stripe.com/connect/webhooks
