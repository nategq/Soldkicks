# SoldKicks winner bank verification (dormant)

The only public entry is a same-origin, private POST mounted under
`/api/live/direct-auction/winner-auth`. It is off unless the specific live pilot,
verified terminal drain and dedicated flag are configured. It reads the actual
server-verified user and a seller-scoped, still-fenced winner claim. No losing
bidder or host gets a provider secret. The browser uses Stripe.js
`handleNextAction` on the original connected-account Intent, with no substitute
card or extra Intent. Only signed settlement may create an order or permit shipping.

An off-session `authentication_required` / `requires_payment_method` result
does not expose a client secret. After a separate explicit user click, the
server can re-confirm that exact Intent on-session with the exact original
card under one immutable, time-bounded idempotency lease. It reads current
provider status before and after re-confirming. Other decline codes, pending
or ambiguous evidence, unsupported redirects and manual confirmation remain
closed. The worker will continue awaiting verified terminal events.

Apply the standalone `soldkicks-live-direct-auction-winner-authentication.sql`
only after the production canonical #152 follow-ons in the exact approved
database, with all admission and payment flags held. There are no seeded
attempts. Keep the winner-auth opt-in and payment gates off until real issuer
behavior and connected-account permissions are verified. Required settings:

- `SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH=enabled` and exact production pilot binding.
- `SOLDKICKS_DIRECT_AUCTION_LIVE_PUBLISHABLE_KEY`: that platform's live public key.
- Existing verified dedicated auction terminal drain scope (including its
  restricted read key and signing secret), never a shared/legacy destination.
- `SOLDKICKS_DIRECT_AUCTION_WINNER_AUTH_WRITE_KEY`: distinct production restricted
  auction-winner key, with only Stripe account reads and connected-account
  PaymentIntent confirmation permissions necessary in this route. The prefix
  and account readback do not prove the Stripe credential's restriction policy;
  inspect its actual Workbench configuration before enabling.

Local dependency-injected HTTP tests and isolated SQL fixtures do not prove an
actual issuer challenge. Verify the same-Intent on-session flow, Stripe.js
challenge, raw signed success and declined/abandoned behavior before opening.
This candidate does not automatically cancel an abandoned challenge or bypass
moderation. Disable new admission and review/fence unresolved funds; do not
automatically award another buyer or attempt additional capture.

Stripe references: https://docs.stripe.com/js/payment_intents/handle_next_action
and https://docs.stripe.com/api/payment_intents/confirm.

## Abandoned or failed bank challenge

- Separate **close admissions** from **stop settlement drain**. Do not disable
  the combined live worker/drain scope while exact existing intents or signed
  events remain unresolved. If a change would invalidate the writer/reader
  configuration, first route outstanding evidence through the agreed safe
  drain procedure. New paid actions must remain closed independently.
- Expiry of the 10-hour reservation disables server reconfirmation; it is not
  proof that Stripe canceled, funds were unavailable, or a bidder lost.
  No timeout invokes automatic reconfirmation, cancellation or relisting.
- An authorized operator resolves a stuck case against the exact connected
  account and original Intent in Stripe, after verifying buyer/round binding
  and current capture state. Processing, paid, disputed or inconsistent
  amounts go to payment review, not relist. If genuinely settled, wait for
  the authentic signed success and applicable order/quarantine disposition.
- If an authorized operator cancels an unresolved, verified zero-capture
  original Intent in Stripe, the app still waits for its authentic signed
  canceled event, verified current same-card evidence (original method or
  exact uncaptured Charge), and existing explicit seller relist procedure.
  If Stripe no longer exposes the card binding and provided no matching
  Charge, keep inventory fenced and escalate; never infer cancellation
  evidence or create a second charge, order, or winner.
