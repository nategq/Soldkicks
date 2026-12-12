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
