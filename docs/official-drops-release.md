# SoldKicks Official Drops release

The feature branch started at `7d2c4447f830c6a063c88811ffa84b482c6b5285`. Its base and application rollback checkpoint is `faa1286f7872214a52352f9509bceb2d2a0bd577`. Keep the last known good production deployment available in Vercel.

## Official-only live rollout

- Keep `STRIPE_MODE=test`, live auction auto-payment off, and independent checkout in preview. Only `OFFICIAL_LIVE_CHECKOUT_ENABLED=true` in Vercel Production enables new live Official orders; the older `OFFICIAL_CHECKOUT_ENABLED` flag is sandbox-only.
- Apply the additive [isolated reservation migration](../supabase/migrations/20261204155500_official_live_checkout.sql) before activating the build. The Stripe platform checkout webhook must accept Checkout completion and expiration, PaymentIntent success, charge updates/refunds, and refund creation/update/failure. Do not change the Connect or test webhook destinations.
- The build runs a no-charge preflight against the verified SoldKicks merchant account. It creates and expires one unpaid hosted Checkout session without opening the link or entering payment details. That preflight confirms API access, not a real charge or refund.
- In Admin → Official Drops, create inventory, use supplier shipment for dropship stock, and enable publication only for in-stock items SoldKicks sells in its own name. The buyer enters payment and US shipping in hosted Stripe Checkout. Existing sandbox card IDs are never reused on this path.
- Official timed storefront bids and Live Room auctions are not enabled. Their legacy paths require Sandbox settlement or connected-seller routing. Do not change the global Stripe setting to expand this rollout. An Official auction needs a separate platform-only bid authorization, winner capture, losing-hold release, stock reservation and webhook/fulfillment flow verified in Stripe Sandbox.
- When disabling new sessions, unset the dedicated production flag and redeploy. Keep this webhook and refund routing active so previously issued sessions can settle or expire.

## Payment and reporting

- Public production does not open independent checkout or seller Connect onboarding. The isolated independent Preview flows retain their own payment paths and historical order/hold fees. For new independent orders, the platform commission is 5.9%; the standard US domestic card-processing estimate is 2.9% + 30 cents. This is not a profit guarantee or a live processing surcharge.
- Official inventory uses a platform Checkout Session with zero application fee and no transfer destination. Official refunds use the platform PaymentIntent. Independent refunds retain the existing reversal and application-fee refund.
- Order costs are recorded in cents at reservation. An official checkout reserves one unit under a row lock. A verified Stripe expiry releases it once. A completed order does not add stock back on refund because the pair might already have shipped. Add a returned and inspected pair through the stock adjustment.
- The admin order report separates live and sandbox payments. Net sales subtract successful refunds. Realized profit subtracts recorded costs and the Stripe processing fee when Stripe supplies it. Listing estimates exclude payment fees and refunds. The general dashboard's gross sales and recorded marketplace fees are before refunds.
- For an abandoned order with no saved Stripe session ID, check the Stripe account in the order's recorded mode for a session before releasing the reservation. A signed Stripe expiry is the normal release path. Never release a reservation while Stripe can still accept payment for it.

## Rollback

1. Disable official checkout by removing `OFFICIAL_LIVE_CHECKOUT_ENABLED` from the deployment environment and deploying the configuration. Existing sessions can still pay until they settle or expire. Keep the new webhook and refund handling until any outstanding official orders have been reconciled.
2. Unpublish all official inventory. The following SQL preserves listings, orders, costs and supplier records. Existing independent listings and orders are outside its scope.

```sql
begin;
set local lock_timeout = '5s';
update public.sneaker_listings set status = 'queued'
where is_official and status = 'active';
update public.official_inventory set enabled = false where enabled;
commit;
```

3. Roll back the Vercel application to the last known good deployment only after accounting for outstanding official payments and how future refunds on those orders will be reconciled. For an application-only revert while official orders still need servicing, retain the current checkout/webhook/refund backend and roll back the affected UI separately. Keep the additive database migration so historical order ownership, fees, costs and fulfillment data remain available.

## Hosted launch checks

Use an isolated test database and the SoldKicks Stripe sandbox for test purchases. Official checkout stays disabled wherever test and production data share the same database.

- As a verified test seller, open the storefront, post and remove a sneaker, and open Seller Studio. Keep the storefront open in a separate signed-out buyer session. Start a test broadcast and confirm the inline picture starts automatically and muted. Turn on sound, end the broadcast, and confirm the panel returns to Offline while the inventory remains visible.
- Complete an independent purchase with Stripe's sandbox test card. Verify the destination account receives the transfer and a new Preview order records the 5.9% platform application fee. Processing is separate; existing orders retain their recorded fee. Approve a full refund in the test order's refund workflow. Verify Stripe reverses the transfer, returns the application fee, and the order records the refund.
- Complete an official purchase with the same Stripe sandbox. Confirm the charge has no transfer or application fee, the order records the captured amount and processing fee, and available stock falls by one. Approve a full refund and check that the official order report reflects the refund, with the cost snapshots preserved.
- Resend the paid and refunded webhook events for each order. Confirm each order stays settled once, then expire an unpaid official Checkout Session and confirm it restores one unit. Check the sandbox webhook endpoint points to the isolated environment before sending any events.

## Storefront rollout

Validate [the storefront migration](../supabase/migrations/20261203190556_seller_storefront.sql) and [its SQL tests](../tests/seller-storefront.sql) against a disposable database before applying it to the deployment database. Production recorded the additive migration as `20261203190556`. The live feed starts with 50 rooms and uses cursor pagination to load the rest. Broadcasting follows the existing seller and provider limits.

Keep saved storefront settings and analytics if you roll back the application. Those database additions are compatible with the previous storefront.

Storefront visitors count distinct recorded browsing sessions over the last 30 days. Owner visits, opted-out browsers and visits through Vercel previews are excluded. Repeated visits within the same browser session count once. Paid sales show live-mode orders, excluding orders with a completed full refund recorded by SoldKicks.

## Independent homepage feed

The [homepage migration](../supabase/migrations/20261203191920_homepage_round_robin.sql) adds a read-only query for the independent fixed-price feed. It displays one newest pair per seller first, then returns later pairs in the same seller order until 50 cards or the available inventory runs out. The homepage reveals 20 cards at a time up to that limit. Official Drops, the live feed, and the full marketplace use their existing queries.

Production recorded the additive migration as `20261203191920`. The previous app can continue using its existing homepage query during a rollout or rollback. Run [the round-robin SQL fixture](../tests/homepage-round-robin.sql) against disposable data.

## Repeatable checks

```sh
npm ci --onnxruntime-node-install-cuda=skip
npm run lint -- --max-warnings=0
npm run typecheck
npm run build
node --test tests/checkout-routing.test.mjs
```

Use the existing CPU-only SmartScan install option in CI. For a local runner that blocks Turbopack's internal socket, use `npm run build -- --webpack` and verify the default build independently on Vercel.
