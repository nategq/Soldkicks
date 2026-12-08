# Dormant bid and timer HTTP entry candidate

The Next adapter uses the app's verified Supabase viewer and its account and listing trade guards for the exact room and round before canonical bid admission. The bidder's request contains only the room ID, round ID, retry bid ID, and amount; identity and card information come from verified server-side bindings. The separate timer entry refuses browsers and requires a scoped scheduler authorization; it calls the exact mapped round with the database clock. Neither path delegates to the legacy charge flow.

No route, browser UI, cron, or environment flag imports or enables this adapter. It permits only an explicit offline fixture binding, a reserved `.invalid` origin, and no hosted Vercel environment. Complete the provider trust checks, claim persistence and atomic order/relist integration, dedicated test-mode adaptation, scheduler authentication, and hosted rehearsal before revisiting route activation. Do not remove the dormant guard as a test shortcut.

Run `node --test tests/soldkicks-live-direct-auction-entry.test.mjs`. These tests call the real request boundary with injected test ports; they do not assert hosted Next, Supabase, or Stripe behavior.

## Terminal Stripe delivery candidate

`buildAuctionStripeEventVerifier` handles the raw, size-bounded signed request before any claim or provider read. It accepts only terminal Connect PaymentIntent events matching its explicitly supplied server mode for an existing exact stored claim, then retrieves that same Intent with its latest Charge expanded under the seller's Stripe account context. The existing worker still checks exact amount, fee, buyer and card, signed success or demonstrably uncaptured cancellation, then hands off to the private terminal ledger. The transport does not send a charge, cancel a hold, expose a route, or accept a browser-provided mode.

Run `node --test tests/soldkicks-live-direct-auction-stripe-event.test.mjs` for real Stripe SDK signature verification over isolated fixtures. Provider retrieval and terminal writes are simulated here; durable database fixture tests are separate. Confirm the webhook signing secret belongs to the exact SoldKicks Connect destination, verify the scoped provider key and persistence/notification gates, and prove the full hosted same-build Sandbox run before opening live traffic. The transport can verify signed Sandbox evidence with an explicitly supplied false mode; the live-only worker and release-candidate ledgers still reject Sandbox evidence until a separate, reviewed QA composition is connected.
