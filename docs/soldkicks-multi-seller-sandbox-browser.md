# Multi-seller Sandbox room rehearsal (default off)

The private page /live/direct-auction-sandbox/[roomId] uses the same signed-actor read as /api/live/direct-auction-sandbox/room. This is a separate test room surface, not the public video room, the existing single-seller rehearsal, or the production auction route.

- Requires the exact branch-bound SoldKicks Preview, isolated Sandbox DB, separate Test Stripe scope and immutable DB attestation, approved Sandbox platform, and SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER=rehearsal. The browser transport does not initialize Stripe or retrieve/use the key. Production mode, aliases, absent configuration, active live-worker settings, and wrong origins all fail closed.
- Seed only distinct approved synthetic merchant mappings and test users into the isolated schema. Room/seller bindings and each room's two invited buyers are derived by the DB; a caller cannot supply or see merchant/payment-account IDs. Existing pilot/single-seller IDs must not be reused where excluded by the isolation schema.
- An authorized seller can choose its isolated queued lot, set the opening amount once, and prepare or cancel the draft. Invited buyer can inspect that exact room only. No public state, media action, timer start, card setup, shipping submission, bids, or payment calls are made through this entry. An already-seeded started round can be observed, with controls disabled.
- The composer adds two private wrapper RPC grants only. The old owner-only supporting SQL routines remain inaccessible to the service role. Run both Sandbox DB transport fixtures locally before applying; the actual hosted room/Stripe profile setup is still separate and was not performed by this change.

Hosted rehearsal still requires two admitted test sellers on the exact
protected Preview. Historical Seller A can be admitted only through the
verified-pair attestation in the isolated schema. Seller B must use an exact,
independently verified Stripe Sandbox binding. Neither fixture may use a
personal sign-in or a production credential.
