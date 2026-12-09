# Scheduled SoldKicks live shows

1. A verified host opens **Seller Studio → Schedule shows**, enters a title and a local start time, and publishes the schedule. Start times are displayed in Eastern time. The existing Seller Studio broadcast and auction workflow stays the same.
2. A signed-in, verified buyer taps **Notify Me** on the homepage or Live Rooms. This adds the show to **Notifications → Live Show Alerts** and does not send email by default. **Also email me** adds email for that show. **Turn off email** retains the bookmark; **Remove bookmark** removes future delivery. Emails include a link to manage show emails after signing in.
3. Within two hours either side of the scheduled time, the host selects **Use for my next broadcast**, then uses **Go Live** in Studio. Time passing, opening the camera, unrelated sellers going live, failed Stream calls, and canceled shows do not send alerts.
4. The successful, ownership- and moderation-checked live transition records a single in-app notice per active bookmark transactionally. A small batch of opted-in emails is attempted immediately after the host response; the existing signed DropWatch email cron processes overflow and retries. Emails only use the existing guarded Resend sender and stable marketplace receipt/idempotency ledger. The worker rechecks consent immediately before dispatch. An email already accepted by Resend cannot be withdrawn.
5. If email is paused, unavailable, or awaiting provider confirmation, in-app notices still appear. Email jobs are eligible for retry for up to 30 minutes, and only while the room remains live and the subscription remains opted in. No preview-only email provider, new plan, additional API key, or new cron is provisioned.

## Release and checks

Apply `supabase/migrations/20261209192000_scheduled_live_show_alerts.sql` first to the isolated QA database, then the production database only after approval and QA. The migration adds an isolated private schema, service-gated functions, and a trigger for committed live starts. It does not toggle auction gates, change a payment path, or send mail by itself.

Hosted QA: a verified test host creates and arms a show; two verified test buyers bookmark it, only one opts in to email; the host goes live through Studio. Confirm both private notices appear, only one email job is queued, no email job is admitted on Preview, and repeat start does not create another alert. Verify unsubscribing a leased job prevents dispatch. After rollout, check the existing retry cron and sender configuration read-only; do not send to real subscribers merely to prove deployment.

Fixture: `node --test tests/soldkicks-scheduled-live-shows.fixture.mjs tests/soldkicks-scheduled-live-show-copy.test.mjs` with the same fixture-only PGlite release used by GitHub Actions.
