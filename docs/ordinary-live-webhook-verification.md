# Ordinary Buy Now: verify live Stripe delivery before launch

This is delivery verification only. Do not charge a card, create a synthetic
live seller, or run a financial transaction to obtain an event. Verify normal
purchase processing end-to-end in Stripe Sandbox first. Do not edit existing
Official Drops, auction, legacy checkout, or payout event destinations.

1. Confirm no live rows in `ordinary_buy_now_sellers` or
   `ordinary_buy_now_orders`. Verify using counts only. Use the SoldKicks
   Production Supabase project and Live SoldKicks Stripe platform.
2. Provision two dedicated Live Stripe destinations (if none exist). Stage each
   disabled for the configuration window. Store each revealed signing secret
   directly in its Sensitive/Production Vercel variable; no sharing, logs, or
   files with secrets. Reuse neither a legacy route's secret nor Sandbox's.
   - **Connect/accounts:** Stripe v2 thin, **Your account** (same selection as
     the Sandbox delivery), canonical URL
     `https://soldkicks.com/api/ordinary-buy-now/connect-events`.
     Events: `v2.core.account.updated`,
     `v2.core.account[configuration.merchant].capability_status_updated`,
     `v2.core.account[requirements].updated`.
     Environment key: `ORDINARY_BUY_NOW_CONNECT_WEBHOOK_SECRET`.
   - **Checkout:** Connected accounts snapshot, canonical URL
     `https://soldkicks.com/api/ordinary-buy-now/checkout-events`.
     Pin the tested API version and subscribe only to
     `checkout.session.completed`, `checkout.session.expired`,
     `charge.refunded`, `charge.dispute.created`.
     Environment key: `ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET`.
3. In a separately authorized deployment, set Production
   `ORDINARY_BUY_NOW_LIVE_WEBHOOK_VERIFY_ONLY=1` and
   `ORDINARY_BUY_NOW_INTAKE_PAUSED=1`. Leave
   `ORDINARY_BUY_NOW_ENABLED` unset. Confirm an unsigned POST to either
   canonical receiver returns 400; confirm seller enrollment and seller
   listing entry points remain unavailable and new checkout returns 503.
   Both the live enable flag and verification flag being set is a conflict
   that fails closed. Verification without the intake pause also fails closed.
4. Enable only the new destinations. Observe signed live events in Stripe
   Workbench without initiating paid activity. A matching genuine live event
   returns **202** after signature, livemode, delivery scope, and pre-launch
   empty-state checks. An ignored signed event may return **204**; this is not
   proof of the required event route. If no eligible live event arrives, record
   delivery as unverified rather than treating local synthetic fixtures or
   Sandbox payments as Live proof. A live ordinary seller or order already in
   the DB causes verification-only requests to return 503 for retry, not to
   silently drop business processing.
5. Keep this verification posture until the shipping, tax and new selling-mode
   checks pass. Before switching to normal live handling remove the verification
   flag; use an approved deployment and keep intake paused until the release
   gates are verified. Normal checkout and settlement do not depend on or
   invoke the verification-only empty-state check. Keep rollback and provider
   retry handling in mind; do not remove dedicated platform secrets during a
   temporary intake pause once ordinary Live orders exist.

## 17TRACK transport readback during the same pause

Keep the 17TRACK Production Secret in Production. Do not transfer it to a
Preview. With the same pre-launch verification-only flags and empty ordinary
live state above, use the provider's **Test Webhook** field (not the global
shipping callback setting) with the canonical receiver
`https://soldkicks.com/api/ordinary-buy-now/carrier`. Select the verified
package tracking payload version and Tracking updated. A bad or missing
signature must return 400. A signed tracking update is acknowledged with 200
and `{"status":"signed-delivery-verified"}`; this verifies provider transport
only and cannot update an order. A health GET or a code-path fixture does not
prove live delivery. An existing ordinary live order or seller blocks the
pre-launch route with 503.

Verify pickup separately against a matching bound and registered test
shipment. Do not create live financial transactions, route real customer
shipping data into Preview, or change a global provider callback for a test.
