# Multi-seller Sandbox room rehearsal (default off)

The private page /live/direct-auction-sandbox/[roomId] uses the same signed-actor read as /api/live/direct-auction-sandbox/room. This is a separate test room surface, not the public video room, the existing single-seller rehearsal, or the production auction route.

- Requires a protected Preview of the exact SoldKicks branch and release commit, the isolated database and Stripe Sandbox platform, and an immutable database attestation matching the deployed origin. Both the room and payment switches default off: `SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER=rehearsal` and `SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS=rehearsal`. Do not turn either on without the reviewed test scope.
- The server derives the room, seller and exactly two invited buyer roles from database records. Test buyers accept payment terms and open Stripe Sandbox Checkout in setup mode, return to the same room to verify the card, and save test shipping details. Both buyers must be ready before the test seller can start the countdown.
- During the round, only an invited buyer with verified SetupIntent and shipping can bid. Bid submission writes only to the private ledger. A winner PaymentIntent is created after the countdown through the settlement worker.
- Local HTTP and isolated PostgreSQL fixtures use a synthetic Stripe double. They do not prove hosted Stripe Checkout, the real issuer challenge, signed Stripe event delivery, a receipt or production activation.

Hosted rehearsal still requires two admitted test sellers on the exact
protected Preview. Historical Seller A can be admitted only through the
verified-pair attestation in the isolated schema. Seller B must use an exact,
independently verified Stripe Sandbox binding. Neither fixture may use a
personal sign-in or a production credential.

## Expired round with no accepted bids

On the isolated Sandbox database, install
`auction-multi-seller-sandbox/101-close-empty-round.sql` before deploying the
browser and worker changes. The due worker and the host's protected room can
close an expired round with zero accepted bids. The same database lock protects
bid acceptance and the close. A pending entry authorization is excluded from
winner selection and retained for reconciliation. The listing stays pinned if
any entry attempt lacks terminal release evidence.

Use the Sandbox Stripe connected account and the exact round and consent
metadata to reconcile an unresolved entry attempt before manually releasing its
inventory. Verify the exact intent's capture and cancellation status. A closed
round or the browser's `review` result alone does not establish its Stripe status.


## Setup-only bids and settlement

Apply `102-setup-only-bids.sql` to the isolated Sandbox, and reapply
`97-winner-receipt.sql` with its receipt install scope if receipt access is
enabled. Existing holds and accepted bids remain available for reconciliation.
The worker selects from accepted bids alone. The open room can send a signed-in
settlement kick on expiry. The owner's scheduled worker in `103-settlement-scheduler.sql` also needs to be active
so rounds can settle after all participants leave.

If a winning card requires authentication, complete 3DS on the bound
PaymentIntent. Keep signed webhook delivery active while the order is pending.
