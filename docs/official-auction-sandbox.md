# Direct-to-SoldKicks auction Sandbox

This work does not enable a new payment route. It leaves published, in-stock,
fixed-price Official Drops on their separate live platform Checkout path.
Public timed bids and live auctions remain Preview. No third-party merchandise
is eligible and no Connect transfer or destination charge may be used.

## What the draft covers

- One reserved unit of SoldKicks-owned inventory, sold by the administrator,
  either fulfilled by SoldKicks or by an approved supplier. A reserved unit
  must be unavailable to fixed-price checkout before bids are accepted.
- Only authenticated US buyers who consent to being charged if they win.
  Exact current bid amount; no bids at or after the close; no duplicate open
  authorization for the same buyer and auction.
- A USD manual-capture authorization with Stripe's actual charge
  `capture_before` at least one hour after close. Start with short Sandbox
  rounds only: timed ≤24 hours, live-room ≤10 minutes.
- Capture only the final winner once, release other verified holds, and never
  substitute the second-highest bidder automatically after losing holds have
  been released. An expired or mismatched winner is a failed settlement.

## Still required before turning on live auctions

1. Bind the administrator, listing, inventory reservation, and live room (if
   applicable) in storage. Use separate Sandbox data and Stripe customer and
   payment-method IDs. Add buyer consent and private US shipping snapshots.
2. Implement atomically serialized bid acceptance and payment operations,
   including a pending authorization lease, idempotent capture and release,
   an outbid release job, a close worker and a durable retry queue. Do not
   treat a simulated plan as an executed transaction.
3. Bind Stripe's signed events to the exact round, order, amount, customer,
   and mode. Create the paid Official order and fulfillment snapshot only
   after verified capture. Handle refunds, disagreements, and stale webhooks
   without releasing unpaid items into fulfillment. Preserve the existing
   fixed-price Official webhook and refund path.
4. Exercise the integrated flow in an isolated Stripe Sandbox with no real
   payment details: success, insufficient funds, required authentication,
   stale concurrent bids, no bids, timeout and retries, duplicate events,
   refund, and approved supplier fulfillment. Do not activate live auction
   payments until those checks pass.
