# Buy Now: shipping review (gated)

Leave `ORDINARY_BUY_NOW_SELLER_TRACKING` off until this migration has been applied,
an authorized shipping operator is assigned, and 17TRACK and the signed callback
have been tested on an isolated order. Independent checkout can stay paused for
that validation. This change does not create labels or change any payout schedule.

1. Seller submits the carrier and tracking number from their paid order in My Buy
   Now listings. It is pending review, invisible to the buyer, and does not
   consume 17TRACK quota.
2. Trusted operations fetches the review queue via the authenticated GET on
   `/api/ordinary-buy-now/register-shipment`. Queue entries contain no ship-to
   address. Verify a platform-issued label's destination against the paid order
   in the authorized shipping workflow; do not trust a seller screenshot or a
   status response alone. Do not bind a number if destination cannot be verified.
3. Use the existing registrar POST to bind the exact verified tracking number
   and 17TRACK carrier code, then register that exact pair with the returned tag
   using the authorized account. Record provider acceptance. After a transient
   failure retry only the same existing binding. Do not create a second
   registration or assume a duplicate from the provider is the expected tag.
   The registrar GET includes a separate reconciliation queue for bound paid
   shipments without signed pickup. A row in this queue does not imply that
   17TRACK rejected it. Read back the exact pair and tag before retrying;
   retrieve the same local tag with the existing exact-pair POST if necessary.
4. Verify that a matching signed 17TRACK webhook records carrier pickup; label
   creation is not pickup. A signed status for an unbound/wrong tag, number or
   carrier must not mark pickup. Buyer sees only the bound tracking number.
5. Test both a seller's own paid order and a different seller's order. Verify
   unpaid and held orders do not accept submissions; test repeat submission,
   ordinary buyer privacy, and a late carrier exception. Initial shipping ops
   should use monitored manual review; there is no seller-supplied destination
   verification and no automatic carrier registration in the seller form.

Pickup is fulfillment evidence. It does not trigger a transfer or hold Stripe
direct-charge payouts. Official Drops, storefront bids and Live Room Auctions
continue using their existing flows.

## Receiving orders in the initial 49-state beta

The ordinary Buy Now flow checks a US state and ZIP before reserving inventory
or starting Stripe Checkout. The New York postal-prefix block uses the [USPS
three-digit ZIP districts](https://about.usps.com/what/performance/service-performance/zip-3-by-area-district.htm)
and the Fishers Island ZIP `06390`. It is intentionally conservative for ZIPs
near state boundaries. It is not a postal deliverability or tax-nexus service.

The reservation stores an immutable address. Stripe is sent that same address
as PaymentIntent shipping information rather than collecting an editable
shipping destination. Before fulfillment, the signed event processor reads
the PaymentIntent in the connected seller account and requires shipping
to match the reservation. The shipping operator must verify the effective
carrier-label destination against that address; do not accept a modified,
rerouted, forwarder, or unverifiable label. This does not change a shipping
restriction in Official Drops, storefront bids, or Live Room Auctions.

Before enabling any new live intake: apply the additive migrations, verify live
webhook delivery with intake paused, run an isolated hosted rehearsal blocking NY
and approving a permitted state, verify Stripe reads back the exact pinned
address, confirm the carrier checks on the label and signed pickup path, and
clear applicable state tax requirements separately. No production regression
test should charge an actual card.

## Isolated hosted rehearsal

Use an explicitly authorized, access-protected Preview of the reviewed
`soldkicks/ordinary-seller-tracking` commit. Set
`ORDINARY_BUY_NOW_TRACKING_SANDBOX_REHEARSAL=1` and
`ORDINARY_BUY_NOW_ENABLED=sandbox` only for that branch's Preview, with the
isolated SoldKicks Supabase project and the SoldKicks Stripe Sandbox key and
signing secrets. Do not copy live Stripe or production database credentials.
Keep automatic deployments disabled. The older protected seller rehearsal
branch keeps its existing guards without the new opt-in.

1. Apply the seller-tracking submission and beta ship-to migrations to the
   isolated database. Check that NY is refused before Checkout and that a test
   purchase with an allowed address preserves the pinned shipping details.
2. Use the provider's dedicated Test Webhook for the protected environment to
   check transport. This does not establish that an order was picked up; an
   unrelated signed test notification can be acknowledged without a write.
3. Only register an authorized test shipment with its actual carrier and exact
   bound tag before carrier acceptance. Verify a matching signed pickup sets
   the test order's pickup once. No real charge, production inventory,
   customer shipment data, or global provider webhook setting is needed.
4. Keep seller intake disabled in production until the separate live Stripe
   readback and other release gates pass. This rehearsal does not enable
   storefront or Live Room auction settlement.
