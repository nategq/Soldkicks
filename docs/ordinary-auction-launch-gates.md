# Ordinary seller auctions: release evidence required

This change adds an isolated test policy. It does not attach Stripe Express
accounts to either auction runtime or enable posting, bidding, or settlement.
Existing Live Rooms, storefront bidding, and Official Drops are unchanged.

Before exposing either new ordinary seller mode:

- Record a server-owned lane on each listing or round and bind it to the exact
  verified Express account and current seller agreement. Do not adopt unrelated
  connected accounts or allow ordinary listings to fall back to legacy settlement.
- Persist ship-to and account-scoped buyer consent before taking a bid. Apply the
  same NY state and ZIP exclusion at bid setup, bid submission, winner settlement,
  and shipping readback. The address screen is not a tax clearance or a guarantee
  of deliverability. Confirm the label destination before fulfillment.
- Validate seller-scoped card setup, Stripe Direct Charges and the 7% fee in
  Sandbox. Verify signed settlement, winner-only processing, duplicate protection,
  3DS, declines, failed/canceled orders, and changed-address handling.
- Show that one signed-in seller can post Buy Now, storefront bids, and a live
  round without affecting the existing auction rules or Official Drops.
- Keep each new mode off until its exact revision passes the hosted rehearsal
  and the launch evidence is recorded. Verify the rollback before activation.

17TRACK pickup is fulfillment evidence on Direct Charges; it is not a control
over the seller's Stripe payout schedule.
