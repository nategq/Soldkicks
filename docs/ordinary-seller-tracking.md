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

## Limited Buy Now beta release decision

Prepare a small invited-seller Buy Now pilot on existing Direct Charges and the
7% marketplace fee. Carrier pickup remains mandatory fulfillment evidence, not
a prerequisite for Stripe payout. An enforceable pickup-based payout hold is a
future Buy Now enhancement, subject to separate financial and architecture
review. Do not promise that seller funds are held, or change Official Drops,
Open for Bids, Live Room Auctions, or existing payout settings.

Before enabling intake, obtain approval for the seller roster, caps, covered
destinations and Production release. Keep the existing signed-webhook and
pinned-address checks. Verify the corrected auth return on the exact protected
Preview, product and order limits before Stripe creation, and support/operator
readiness for late shipments, non-delivery, refunds and disputes. Shipping/SLA
terms must be disclosed before checkout, with a monitored route for prompt
buyer notice and refund when necessary. A pickup scan is not delivery and does
not clear an unresolved-order cap or a refund/dispute hold.

Keep the intake pause available, while leaving paid orders, support, shipping
and signed reconciliation running during a stop. A missing cap configuration,
broken support/reconciliation, or unexplained financial discrepancy is a stop
condition. Do not resume or expand the beta automatically.

Approved temporary ceilings for the regular Buy Now beta: three invited verified
sellers, $250 per order, one unresolved order per seller and $750 unresolved
platform-wide. A reservation counts before Stripe creation; retrying must not
allocate new capacity. Review after ten paid orders or 14 days, whichever
comes first. Draft settings are private and inactive, and the initial guard
cannot go above the approved ceilings.

Future Owner/Admin settings must authorize the verified owner on the server;
buyers, sellers and non-owner staff must not read or write these controls.
Use a single transactional, version-checked operation for settings and invites
under the same reservation lock. Save actor, before and after values, reason,
timestamp and request ID in an append-only audit log in that transaction. Never
store payment credentials, buyer addresses or raw provider payloads in the log.
Require explicit updated approval and release review before raising a ceiling.
An owner may configure limits only through this future audited path; the draft
does not grant any settings access or enable a dashboard.
