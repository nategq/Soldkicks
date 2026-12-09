# SoldKicks Phase 2: release one batch at a time

Baseline audited: `c80d91a`. This document does not change Production configuration, payment modes, connected accounts, or seller balances. Preserve the independent seller's existing direct charge, 7% fee, no entry hold, and signed winner-only settlement, as well as fixed-price checkout and Official Drops.

## What already exists

| Feature | Current implementation | Remaining work |
| --- | --- | --- |
| Bids and timers | `MultiSellerAuctionPanel.tsx`, the live browser transport and the private writer accept a verified buyer's manual bid. The worker claims the highest bid against the database deadline. A legacy Studio has 15/30/60-second controls, but those are not the live multi-seller settlement timer. | Private proxy ceiling and ordered offers; 10/15/30/60-second policies with deterministic settlement. |
| Live queue and Buy Now | Seller Studio can choose a queued sneaker and `room.tsx` can display a pinned listing. The listing marketplace already supports fixed-price purchases. | Public ordered Up Next, size/condition/price reference labels, and a separate fixed-price live pin with shared allocation protection. |
| Show bookmarks and alerts | Live room discovery exists. Scheduled storefront drops and DropWatch follows have notification plumbing, not show subscriptions. | Scheduled show identity, opt-in bookmarks, and one live-transition delivery per buyer and channel. |
| Shipping and tracking | Orders store fulfillment and seller-entered tracking. A separate 17TRACK quota and carrier-acceptance flow are Preview-only. Current winner settlement is per item. | Group same-show shipments, quote incremental shipping, show business-day SLA and verified tracking. Do not assert payout control on current seller-owned Stripe accounts. |
| Hosted smoke | Test-mode rehearsals, private room/media controls and database composition fixtures exist. | Repeatable browser runner with stable alias, dedicated buyers, timing evidence and teardown. |

## Batch 1: proxy bids and the server countdown

- New mode and increment are fixed when the host prepares the round. Sudden Death never extends. In Anti-Snipe, an accepted competing bid in the last three seconds that changes the public price or leader adds five seconds. Replays and private-only ceiling increases do not extend.
- The database locks the same round for bid acceptance and winner claiming. UTC server time decides whether a bid lands before the deadline. Browser countdown is presentation only. Equal ceilings favor the earlier accepted offer. A ceiling is never a charge amount: the visible clearing amount cannot exceed it. Do not show other buyers' ceilings, even to the host.
- Keep idempotent bid IDs, exact same-actor verified setup and shipping proof, frozen seller account, immutable winner/order linkage, webhook replay deduplication and stock rules. New UI is enabled only after the database reports support and the feature is explicitly opted in. Keep existing rounds compatible during deploy and rollback.
- Release gates: focused browser transport and UI contract tests, SQL fixtures for ties/overbids/expiry/last-three-second updates/idempotent retries/old rounds/authorization, all regressions, typecheck, lint, and a hosted test of the exact release candidate before enabling new paid behavior. Test both modes including winner-only capture, no entry hold, signed settlement and one order/receipt. Check viewer and host on mobile. Never charge a real card simply to prove deployment.

## Batch 2: queue, fixed-price pins and show alerts

- Establish a show ID separate from its room session. A seller-only ordered queue with safe buyer-visible projections can expose verified retail/MSRP and dated market estimates if licensed data exists; omit estimates when there is no trustworthy value.
- Keep the auction lot separate from the Buy Now pin. Reuse the fixed-price payment path and reserve the exact inventory variant before Checkout so the same pair cannot be sold while auction-locked or after another purchase. No camera or chat reset when the queue changes.
- Use unique show/user bookmarks and an outbox created in the real host transition to live, not the scheduled clock. Deliver through existing email and in-app channels with idempotency, opt-out and stale/canceled show handling; don't promise exact email delivery latency. Preview-test with existing providers and no paid upgrades before release.

## Batch 3: combined shipping and one-command QA

- Use a shipment group scoped to seller, buyer, show and a normalized locked ship-to address. Preserve one paid order per win, explicit receipt lines and a shipment-to-order allocation ledger. Record a deterministic quote and charge only the positive shipping increment for an eligible subsequent win, rather than charging a second full label. Serialize group allocation; test large or split packages, pending authentication, cancellation, refund proration and retry. Disclose shipping before bidding and don't increase an already authorized payment.
- Scope the two-business-day SLA to shipment tracking and operations until the approved Stripe configuration is reviewed. Show due timestamp and time zone, reminders and exception review; seller-entered labels do not count as carrier possession. Reuse the isolated quota-guarded 17TRACK candidate only if the approved free account, rights and trusted carrier events are verified. Do not promise a scan-conditioned payout on Standard/direct charges or change payout ownership, liability or the architecture without separate approval.
- Add `scripts/qa-live-auction-smoke.mjs` for protected `qa-sandbox` only. Require an exact expected deployment SHA, isolated Supabase and Stripe test mode, and existing dedicated test users in separate contexts. Keep credentials in the runner's secret store; no live credentials, shared cookies or public bypass links. Verify a short two-buyer round, one winner charge, 7% fee, one order, winner-only receipt and no duplicate on Stripe replay. Time the warm path from seeded readiness, keep setup outside the timer, and target under 60 seconds without skipping assertions or hiding slow delivery. Keep forced 3DS, decline and concurrency in a separate extended suite.

References: [Whatnot bidding and timers](https://help.whatnot.com/hc/en-us/articles/14932924544141-Bid-on-an-item-during-a-show), [Whatnot Smart Bundling](https://help.whatnot.com/hc/en-us/articles/16285911553677-How-Smart-Bundling-works), [TikTok Shop LIVE Events](https://seller-us.tiktok.com/university/essay?knowledge_id=6837836318344962).
