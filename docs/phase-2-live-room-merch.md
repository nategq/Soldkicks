# Phase 2 live room merchandise

Up Next only projects sneakers a host explicitly added to that room's queue. The host can prepare a list in Seller Studio before broadcasting, move entries earlier, and remove them. Only eligible live-only items are shown when the room is live. Cards show published photo, size and condition and the listing's retail amount when one exists. Retail is not calculated market value; no market-price provider is configured for this feature.

This release exposes only **Up Next** and **Notify Me**. The Up Next HTTP route accepts only queue edits and returns only the viewer queue and authorized host queue choices. Private legacy pin storage does not surface in Studio, the live viewer or the API. The queue does not change the current auction pin, reserve stock, or start a payment. Inventory eligibility still hides listings that cannot be shown.

## Deployment

Apply `supabase/release-candidates/soldkicks-phase2-live-room-merch.sql` only after the canonical multi-seller stock locks exist on the target. This adds a private schema and service-only read/write RPCs; it doesn't write orders, payment, listing or auction state. With the candidate in place set `SOLDKICKS_LIVE_ROOM_MERCH=enabled` on the verified target to show the new panels. Turn off the flag to hide the feature without deleting previous selections. Keep Sandbox and Production configuration separate.

## Independent Buy Now production limitation

Independent Buy Now and fixed-price pins are not part of this release. The room panel does not link to the legacy fixed-price Checkout or offer a purchase control. The legacy independent route still permits approved test checkout elsewhere, but its destination-charge payment does not enforce carrier-gated proceeds; Production intentionally blocks that route. Official live checkout is a separate retail flow and must not be reused. A Connect user enrolled through the new self-service auction flow also currently receives `independentQueueOnly` listing permissions; this does not let them create a fixed-price listing. 

A manual payout schedule is not sufficient for full-dashboard connected accounts; sellers may still initiate a manual payout. Do not switch payout settings or reuse the live auction's direct charges for this safeguard without Stripe-confirmed controls and a separately approved and verified per-order design. The existing independent, no-network fixture composes a signed carrier acceptance with a held separate-charge Sandbox allocation and idempotent transfer. That test does not approve or change liability, routing, or account settings in Production. See [Stripe's payout-control limits](https://docs.stripe.com/connect/platform-controls-for-stripe-dashboard-accounts#control-payout-timing) and the separate release gate.
