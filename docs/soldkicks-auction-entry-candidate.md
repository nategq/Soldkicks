# Dormant bid and timer HTTP entry candidate

The Next adapter uses the app's verified Supabase viewer and its account and listing trade guards for the exact room and round before canonical bid admission. The bidder's request contains only the room ID, round ID, retry bid ID, and amount; identity and card information come from verified server-side bindings. The separate timer entry refuses browsers and requires a scoped scheduler authorization; it calls the exact mapped round with the database clock. Neither path delegates to the legacy charge flow.

No route, browser UI, cron, or environment flag imports or enables this adapter. It permits only an explicit offline fixture binding, a reserved `.invalid` origin, and no hosted Vercel environment. Complete the provider trust checks, claim persistence and atomic order/relist integration, dedicated test-mode adaptation, scheduler authentication, and hosted rehearsal before revisiting route activation. Do not remove the dormant guard as a test shortcut.

Run `node --test tests/soldkicks-live-direct-auction-entry.test.mjs`. These tests call the real request boundary with injected test ports; they do not assert hosted Next, Supabase, or Stripe behavior.
