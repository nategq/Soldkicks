# Multi-seller Sandbox room rehearsal (default off)

The private page /live/direct-auction-sandbox/[roomId] uses the same signed-actor read as /api/live/direct-auction-sandbox/room. This is a separate test room surface, not the public video room, the existing single-seller rehearsal, or the production auction route.

- Requires a protected Preview of the exact SoldKicks branch and release commit, the isolated database and Stripe Sandbox platform, and an immutable database attestation matching the deployed origin. Both the room and payment switches default off: `SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER=rehearsal` and `SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS=rehearsal`. Do not turn either on without the reviewed test scope.
- The server derives the room, seller and exactly two invited buyer roles from database records. Test buyers accept payment terms and open Stripe Sandbox Checkout in setup mode, return to the same room to verify the card, and save test shipping details. Both buyers must be ready before the test seller can start the countdown.
- During the round, only an invited buyer with current card and shipping proofs can bid. The first entry requires a verified canceled test hold before bid insertion. Replayed requests reuse the original proof rather than creating another hold.
- Local HTTP and isolated PostgreSQL fixtures use a synthetic Stripe double. They do not prove hosted Stripe Checkout, the real issuer challenge, signed Stripe event delivery, a receipt or production activation.

Hosted rehearsal still requires two admitted test sellers on the exact
protected Preview. Historical Seller A can be admitted only through the
verified-pair attestation in the isolated schema. Seller B must use an exact,
independently verified Stripe Sandbox binding. Neither fixture may use a
personal sign-in or a production credential.
