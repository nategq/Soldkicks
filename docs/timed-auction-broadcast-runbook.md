# Timed auctions + public broadcasting — readiness runbook (Phase 7)

Status: code readiness merged behind default-closed gates. Nothing here opens
live transactions. Owner policy (2026-12-26): any eligible customer can
register, become a verified seller, and host their own live auctions; no
follower-count or previous-sales requirements; never permanently restricted
to a pilot account or administrator.

## What shipped in Phase 7
- `src/lib/timed-auction-policy.ts` — gate (`STOREFRONT_TIMED_AUCTIONS=enabled`
  + live Stripe + live key, production only, default closed), livemode-aware
  hosted-checkout URL validation, winner-only direct-charge parameters
  (seller Stripe-Account context, `application_fee_amount` = 700bps, no
  transfer/on-behalf-of), intent verification, seller payment feedback
  (successful / declined / authentication required / pending / canceled;
  pending never shown as successful), one-click restart eligibility (only
  after definitive failure with every attempt terminal and no successor).
- `src/lib/public-broadcast-policy.ts` — gate
  (`SOLDKICKS_PUBLIC_SELLER_BROADCAST=enabled`, default closed), emergency
  stop (`SOLDKICKS_BROADCAST_EMERGENCY_STOP=enabled`), eligibility
  (confirmed email + seller agreement + Stripe charges/payouts enabled with
  no due requirements; suspension/ban blocks), moderation actions by role,
  bidding eligibility (saved payment method, free bidding, unresolved
  payment failures block).
- Seller settlement panel now shows the payment-feedback label and a
  "Restart auction / Relist item" action (existing relist preserves photos,
  description and listing information).
- `supabase/release-candidates/soldkicks-timed-auction-live.sql` — draft
  livemode-aware settlement schema, default-closed controls, service-role
  only. NOT applied.

## Still required before opening either gate
1. Verified encrypted DB backup + isolated restore drill.
2. NY sales tax registration/collection decision and implementation.
3. Apply timed-auction SQL (owner authorization) and wire the live
   settlement worker to the generalized table; rehearse in Stripe test mode
   end-to-end (decline, 3DS, pending, restart, second chance).
4. ~~Replace pilot broadcast pinning with `broadcastEligibility` in the live
   host entry path; host moderation + viewer report/block UI.~~ Done in code
   (WS4): studio entry, `/api/rooms` prepare/start and the stream-token
   camera path use `broadcastHostEntry`/`assertPublicBroadcastHost` once
   `SOLDKICKS_PUBLIC_SELLER_BROADCAST=enabled` (pilot pinning unchanged while
   closed; the emergency stop also blocks pilot starts). LiveChat
   report/block/host-moderation UI is fed from the
   `SOLDKICKS_COMMUNITY_PHASE12` + `SOLDKICKS_LIVE_PHASE12_MODERATION`
   double gate. Both remain off until the SQL/moderation prerequisites pass.
5. Hosted E2E + iPhone/Android/desktop device QA, including mobile
   broadcasting.
6. Owner flips gates deliberately, stepwise, watching payment feedback and
   moderation queues; emergency stop available throughout.

## Invariants
Free bidding, no authorization hold, winner-only payment, non-winners never
charged, 7% commission, duplicate charge/order prevention, no private
payment information in chat or host views, logo/theme/layout preserved.
