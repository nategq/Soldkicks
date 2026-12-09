# Independent multi-seller 3DS ledger (dormant)

Apply only after review of the separate writer and signed terminal candidates.
This candidate does not change the hard-null live attestation or permit
production traffic. No Stripe credential, provider call, payout or refund is
added by the SQL.

The read port requires the signed-in exact winner and joins the immutable
room/round/lot, buyer consent, canceled entry proof, sealed shipping and
stock lock. It returns private provider IDs only to the trusted service.
Moderation, inconsistent bindings and any terminal handoff close the port.

Same-Intent, original-card confirmation requires the initial durable confirm
attempt and one 10-hour immutable lease. The database computes and checks the
same deterministic idempotency key as the Stripe transport. The round lock
serializes this reservation with the terminal writer. Expiry cannot renew
the lease, authorize a replacement charge, cancel payment or release stock.

An optional completion port stores independently fetched processing or full
success evidence after the exact lease. It records no order, cannot change
stock and does not replace the raw signed Stripe terminal event. Current
transport can continue to await signed settlement; if wired to completion,
forward only the server-verified seller-scoped Intent observation, not values
submitted by the browser. For timed-out or abandoned challenges, preserve
the reservation and use supervised verified disposition. No automatic retry
or relist follows an expiry, processing observation, or issuer failure.

The fixture substitutes local-only attestation and synthetic provider
evidence. Actual 3DS and signed settlement have not been exercised on Stripe
by this SQL fixture.
