# SoldKicks pilot scheduler (staged, do not enable yet)

It uses existing, installed `pg_cron`, `pg_net` and Supabase Vault. The app and worker
continue to own authorization, canonical winner selection, and settlement idempotency.
A one-minute tick queues only if there is due mapped work or already-bound stale
verification work. Empty ticks do not call Vercel. The queue call alone is not a
successful settlement; inspect sanitized Vercel results and canonical state.

## Mandatory queue isolation

Verify effective privileges on the managed pg_net request queue before any
hosted activation. It can hold an outbound Authorization header while a
request waits. Never queue a reusable credential unless the queue is isolated
from browser roles. The dispatcher checks that before using Vault. Leave
unrelated existing network jobs intact.

Ask the Supabase project owner/support to identify direct/inherited queue privileges
and cooperating owners before any ACL change. Audit active job owners and all
database hooks/RPCs with pg_net dependencies; confirm no driver is meant to use low
privilege access to this extension-internal queue. Existing approved network jobs
must retain their runtime owner/role privileges. Confirm PostgREST exposes no
direct/indirect path, including SECURITY DEFINER wrappers returning or modifying
queue rows.

If Supabase confirms grant ownership and safe dependency impact, the narrow proposed
managed change is to remove table-level SELECT/INSERT/UPDATE/DELETE/TRUNCATE
on `net.http_request_queue` from PUBLIC, anon and authenticated (including those
effective rights from role membership), and remove any separate column-level
SELECT/INSERT/UPDATE grants for these roles. Keep service/cron roles' rights and
network job definitions unchanged. Do not apply broad schema/extension changes or
alter pg_net internals. Recheck effective column/table privileges, rerun existing
network jobs' prior regression paths with their existing owners, and verify
a new extension upgrade cannot silently reintroduce exposure before every dispatch.
If the managed ACL is not safely changeable, this bearer scheduler remains blocked;
use an existing authorized commercially allowed scheduler with private secret storage
instead of exposing a credential.

## Coordinated cutover

1. Verify exact environment and approved merchant/account routing, production app/worker
   readiness on commercially eligible hosting, canonical scheduler and hold recovery
   migrations. Install the scheduler candidate only after these. It creates no job and
   performs no network or Vault writes.
2. Once queue ACL is verified safe, create one cryptographically random auction-only
   bearer in Vault as `soldkicks_direct_auction_scheduler_bearer` and Vercel Sensitive
   Production `SOLDKICKS_DIRECT_AUCTION_SCHEDULER_BEARER` via authorized secure UI
   or credential handling. Never paste it into SQL Editor, an RPC result, logs,
   CLI history, source, tickets or chat. Do not use the DropWatch or worker bearer.
3. Once deployment and endpoint checks pass, use the project-owner role to schedule:
   `select cron.schedule('soldkicks-direct-auction-pilot-dispatch','* * * * *','select soldkicks_auction_direct.dispatch_due_pilot_from_cron()');`
   Confirm only one matching named job, once-minute cadence, before admission.
4. Verify idle tick does not enqueue and due test dispatch reaches exact public origin
   via TLS. Confirm authenticated private response and signed Stripe settlement before
   real bidding. Do not place a live charge for testing unless explicitly approved.
5. Pause: stop new admission first. Keep in-flight worker/settlement available until
   outstanding authorization and terminal events drain; then unschedule only the
   auction-specific job with `cron.unschedule('soldkicks-direct-auction-pilot-dispatch')`.
