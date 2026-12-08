# SoldKicks pilot scheduler

Supabase Cron checks for mapped due rounds and stale card verification holds once
per minute. Empty ticks return `idle`. For due work it calls the existing auction
worker at the canonical SoldKicks production URL. The worker still selects the
winning bid, limits each batch, and handles Stripe retries and replay.

## Setup and verification

1. Verify the canonical scheduler and hold-recovery schema are installed. Apply
   the scheduler candidate as the project owner. It installs the PostgreSQL HTTP
   extension in `soldkicks_auction_http`, a private schema for the direct HTTPS
   call. Verify `anon`, `authenticated` and `service_role` have no schema `USAGE`
   and cannot execute the scheduler function. The candidate creates no job.
2. Store one distinct random base64url signing secret in Supabase Vault as
   `soldkicks_direct_auction_scheduler` and in Vercel as Production Secret
   `SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET`. Keep the value in the authorized
   secret-handling path. The HTTP request carries a 30-second signature for this
   worker route. It uses no shared `pg_net` queue.
3. Leave real-money bidding off and validate the canonical worker in `verify`
   mode. A signed HEAD returns a `verified_read_only` status header after a bounded due-round
   lookup, without calling Stripe or cleaning up holds. Verify hosted payment
   behavior with Stripe test credentials in the isolated Sandbox.
4. After deployment and endpoint checks pass, install the job as the owner:

   ```sql
   select cron.schedule(
     'soldkicks-direct-auction-pilot-dispatch',
     '* * * * *',
     'select soldkicks_auction_direct.dispatch_due_pilot_from_cron()'
   );
   ```

   Check that there is one matching job, that idle ticks stay idle, and that
   due work can reach SoldKicks without a browser in the room. Review the worker
   outcome and canonical order state. A `review` response needs investigation
   even if the SQL job itself completed. A live `202 accepted` only acknowledges
   the authenticated dispatch; the Next.js `after()` callback performs bounded
   settlement and hold recovery. It does not prove a charge or order. Native
   HTTP keeps managed TLS and timeout defaults and uses HEAD to avoid followed
   redirects. Confirm actual hosted timeout/cold-start behavior and the next-tick
   retry before admitting bids.
5. Pause new auction admissions first during an incident. Keep the worker and
   webhook available while in-flight payments drain. Then unschedule only the
   auction job with `cron.unschedule('soldkicks-direct-auction-pilot-dispatch')`.
