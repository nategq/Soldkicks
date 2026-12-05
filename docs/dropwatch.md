# SoldKicks DropWatch™
Public calendar: /releases. On the homepage, the DropWatch™ shortcut scrolls to the existing Upcoming Drops section; use its header or Close DropWatch to collapse and reopen it without leaving the homepage. Admin: open DropWatch in the existing admin dashboard.

- The calendar is US-only. Enter an Eastern launch date; specify an exact time only if the official source gives one. Rumors have no countdown or alert. Release time is stored as an absolute timestamp.
- Add or edit individual releases in the admin dashboard, including drafts, verified sources, priority and rights-cleared uploads. See product photos as optional rather than copying or hotlinking brand photos. Browse and shop on SoldKicks without leaving the calendar.
- The reviewed file src/data/dropwatch-approved.json is the first-party import feed. Add only administrator-approved release facts from official sources; include evidence by URL, no copied descriptions or external images. No scraping, unofficial APIs or retailer content syndication. Updates to this file go through GitHub review like application code. The production Vercel daily job imports it with a server-only credential; previews do not import.
- For a correction in the feed, increase that brand/SKU's revision. Keep one row per trimmed, case-normalized brand/SKU. Replays do nothing; dates that move are marked; priority, images, and publish settings of existing records are preserved. Remove aged-out entries from the JSON as needed; removing them from the feed does not remove their calendar pages. Disable obsolete announcements using the admin controls.
- Signed-in follows for a specific release, a brand or all of SoldKicks are in-app. Optional release email reminders require verified opt-in (see below). No card is required to browse or follow. A reminder reflects the latest confirmed launch.

## Brand calendar and RSS photo setup

1. Open the **Soldkicks Marketplace Preview** project (ref `aloahvgxogdhyflipppr`, used by SoldKicks production) in Supabase. Open **SQL Editor → New query**.
2. Paste and run the entire [brand calendar and RSS photo migration](../supabase/migrations/20261204000000_dropwatch_brand_calendar_photos.sql) once. It is additive and can be rerun. Do not run it in SixthHost.
3. Verify the result:
   ```sql
   select to_regclass('public.dropwatch_rss_photo_candidates') as candidates,
          to_regclass('public.dropwatch_brand_year_idx') as calendar_index;
   select column_name from information_schema.columns
   where table_schema = 'public' and table_name = 'releases' and column_name = 'image_url';
   ```
4. After the migration and PR are deployed, the existing daily Vercel cron imports the revised approved catalog and looks for exact style-code photo candidates. No new API keys or jobs are needed. Candidate failure does not undo a successful release import. Backfilled dates before the import day appear on the calendar without automatically resurfacing in the social feed or webhook.
5. In **Admin → DropWatch**, open a release and review **RSS photo review**. Inspect the article and exact image; approve only if it is the exact colorway/style and you have permission to serve it on SoldKicks. Existing uploads take priority. RSS does not confer publishing rights; photos without permission stay private. RSS photos are not reused in social posts. Removing an approved URL can take up to 15 minutes to clear the image cache.
6. Check the brand pages and month filters. A full calendar year means all **cataloged** records for that year, not every unpublished launch. The approved JSON is the source for releases and official dates; RSS is a discovery source for photos only, not confirmation or a yearly backfill.

The image endpoint accepts only a release UUID, never a supplied URL. It serves approved raster assets for published releases, refuses upstream redirects and oversized or unexpected content, and cards fall back cleanly if the image is unavailable.

## The Sneaker Database via RapidAPI

Run all three migrations in chronological order, including [the provider switch](../supabase/migrations/20261204002000_dropwatch_sneakerdb.sql). The middle migration was the original KicksDB preview and is retained only as part of the database migration history.

The daily production job uses [The Sneaker Database's Basic endpoint](https://rapidapi.com/tg4-solutions-tg4-solutions-default/api/the-sneaker-database). It skips the provider until these server-only Production settings are configured in Vercel:

- `RAPIDAPI_KEY`: a dedicated subscribed RapidAPI application key. Do not place it in source, client-side environment variables, or logs.
- `RAPIDAPI_MONTHLY_REQUEST_BUDGET`: an integer between 12 and 372, no higher than the verified Basic quota. Confirm that the account's plan has a provider hard cap and does not allow billable overages before enabling. RapidAPI freemium enrollment can involve a card hold and usage charges, so do not enable it by default.

The adapter checks the near-term window daily and rotates through a saved month/page for each of six brands across the current and next year, with Jordan first. It uses at most twelve requests per day and counts them against a rolling 31-day budget before requesting any data. Only products with exact dates/SKUs are imported; provider-only dates remain unconfirmed and are not pushed to social feeds. Coverage depends on the upstream data. Admin edits and confirmed dates take precedence.

- Set `DROPWATCH_RAPIDAPI_IMAGE_RIGHTS=verified` only once SoldKicks has documented permission to publicly serve the applicable studio photos through its proxy. No individual approval is then required.
- Set `DROPWATCH_LICENSED_RSS_PUBLISHERS` only for publishers whose images can lawfully be republished on SoldKicks under an applicable license (exact names: `Sneaker News`, `Nice Kicks`, `Sneaker Bar Detroit`, `Just Fresh Kicks`). Matches for those sources will publish automatically, with exact SKU validation. Other RSS candidates remain private unless individually cleared.
- Uploaded photos stay first. The proxy serves only allowed raster assets, and missing images degrade to the existing placeholder. Social photo permissions are separate.

### Pinto Studio StockX enrichment

The same RapidAPI app key may be used for both products, but the app must be subscribed to each independently. Do not activate either job with an exposed key. Once a replacement is saved privately in Vercel and the plans' independent hard limits are verified, set `DROPWATCH_RAPIDAPI_KEY_ROTATED=verified` along with the applicable budgets.

- `DROPWATCH_STOCKX_REQUEST_BUDGET` accepts 1–30 requests per rolling 31 days (independent of TG4). Leave it unset until the plan's provider hard cap and the applicable storage terms have been confirmed. Allow room for requests from the RapidAPI playground; do not use this app key for additional jobs.
- StockX rotates Jordan, Nike, adidas, Reebok, New Balance, ASICS and Gucci keyword pages (20 results per call). It caches successful records privately by brand and normalized exact SKU, or a private StockX ID when the SKU is absent. No generated identifier is displayed as a real SKU. A normalized model name is retained, but never joins two different exact SKUs. Same-brand unambiguous matches enrich existing releases without duplicating cards or overwriting a reviewed date.
- A StockX asset is stored and displayed automatically only when `DROPWATCH_STOCKX_IMAGE_RIGHTS=verified` under documented commercial rights. Data access is not a photo license. An independently licensed TG4 image or exact-SKU RSS image can serve as a fallback. Do not use article publication timestamps as launch dates or treat resale asks as MSRP.

StockX cache rows with a real style code, a valid launch date, and a canonical product URL can appear on the calendar as unconfirmed releases without waiting for an existing entry. Identity-only browse rows remain private. Re-filtering the cache makes no RapidAPI calls. Photo licensing is independent of publishing release facts, and providers may require a detail lookup for data missing from a browse response.

### Exact-SKU enrichment
The sync now uses the provider's product-by-style endpoint once per scheduled run, picking a published upcoming Jordan first, then Nike, then other brands. It ignores returned results whose brand or exact SKU differs, counts attempts before requesting, holds an attempted release for seven days, and never overwrites a confirmed date. A one-time test may reserve an extra exact call while respecting the 30-request rolling cap. Unlicensed image URL candidates are maintained privately and cannot display on public cards.

### DropWatch email reminders

Release email reminders are a separate opt-in. Recipients must click the signed confirmation link and submit the confirmation form. Optional ZIP is kept private and used only to build store-finder links. Unsubscribing disables reminders and removes the saved address and ZIP. First-party, date-confirmed drops qualify; an exact time is required for the approximately one-hour reminder. Date-only launches are eligible for a drop-day message at 9 a.m. Eastern, without claiming an official launch time.

Production needs the existing verified SoldKicks `RESEND_FROM_EMAIL`, a send-enabled `RESEND_API_KEY`, and a private `DROPWATCH_EMAIL_SECRET`. Configure a separate Supabase Cron job (every five minutes) to POST to `/api/cron/dropwatch-email` with a scoped bearer derived by HMAC-SHA256 of the literal `dropwatch-email-cron:v1` using the email secret. Store only that scoped bearer in Supabase Vault, never in the job command, docs, or logs. Delivery jobs are leased and use stable Resend idempotency keys. Initial app limits are 20 confirmation sends and 50 alert attempts per UTC day; delivery is subject to the shared Resend plan and sender configuration.

### Main Admin dashboard and monthly approvals

The private Approvals tab at `/admin?tab=approvals#dropwatch-photo-approvals` shows only eligible photos for current-month homepage slots 26–30. Slots 1–25 are featured without a review requirement for the release itself. Auto-publication of third-party images requires documented source-wide commercial reuse permission; other saved images stay private unless an admin separately clears them through release management. Review approvals are bound to the exact saved image and recheck current slot membership in the database.

Sync Now is administrator-only, checks the current feeds, and uses at most one exact-SKU StockX request against the 30-request rolling cap. The regular scheduled defaults are unchanged.

## Isolated Preview acceptance (2026-12-05)

- Sandbox `uorfkmptxsgwdkezacyc` initially had no release rows. Seeded 40 already-approved first-party entries from `src/data/dropwatch-approved.json` at `ba258481ea95fd3bc5ccfc75ae3094b303f4d32d` using insert-only SQL guarded to an empty release table and disabled social settings. All 40 entries are tagged `calendar_archive` to suppress social publication. A read-back showed 40 published entries, 14 upcoming, zero social jobs, zero email jobs and zero email subscriptions.
- No production copy, photo scraping, licensing changes, third-party API requests, emails or social posts were made. Sandbox release photos intentionally keep their missing-image fallback. Production read-only audit showed 40 published entries, 14 upcoming (Nike 7, Jordan 2, New Balance 5) and 22 stored photo pointers; photo pointers are not independent verification of accessibility or reuse rights.
- The approved release source covers six brands. Gucci has a public brand calendar but no published release in this dataset. Added Puma and Timberland brand calendars and two date-only reference records. [PUMA calendar](https://us.puma.com/us/en/launch-calendar) and [product page](https://us.puma.com/us/en/pd/hybrid-rcn-hyrox-nitro-elite-camo-mens-training-shoes/315571?swatch=01) support PUMA `315571_01` for Dec 5 at $275. [Timberland announcement](https://newsroom.timberland.com/latest-news/timberland---aim--leon-dore-fw26-collaboration/s/6bf16e43-8376-4f29-aff8-c080ff60b450) and [product page](https://www.timberland.com/en-us/p/men/footwear-10039/mens-timberland-x-aim-leon-dore-6-inch-waterproof-boot-TB0A427P09H) support `TB0A427P09H` for Nov 28 at $260. Neither has an exact confirmed launch time or permission for photo reuse. The PUMA MB.06 Safari was not imported because the official product page and calendar disagree on the date. Don't invent missing dates or transfer photo rights from a different environment.
- Social delivery has versioned payloads (Instagram, Facebook and X) and an authenticated n8n/Make webhook path; production's destination was disabled during the audit. No send or cross-post was tested. The last observed StockX request was Dec 3, and the last RSS candidate was Dec 4. No TG4 Sneaker Database request reservation was observed.

### Verified expansion and notification acceptance

- The next Sandbox pass added three more date-only records without external photos or invented times: [PUMA women’s product page](https://us.puma.com/us/en/pd/hybrid-rcn-hyrox-nitro-elite-womens-camo-training-shoes/315572?swatch=01) and the [official launch calendar](https://us.puma.com/us/en/launch-calendar) for `315572_01` (December 5, $275); [black Timberland product page](https://www.timberland.com/en-us/p/men/footwear-10039/mens-timberland-x-aim-leon-dore-6-inch-waterproof-boot-TB0A427P09I) and the [ALD announcement](https://newsroom.timberland.com/latest-news/timberland---aim--leon-dore-fw26-collaboration/s/6bf16e43-8376-4f29-aff8-c080ff60b450) for `TB0A427P09I` (November 28, $260); and [Timberland x Peanuts product page](https://www.timberland.com/en-us/p/timberland-x-peanuts-121456/mens-timberland-x-peanuts-6-inch-waterproof-boot-TB0A5RNWEKW) and [official announcement](https://newsroom.timberland.com/latest-news/timberland-and-peanuts-team-up-to-celebrate-the--art-of-staying-cool-this-holiday-season/s/6b3d8dc0-b743-45c5-be97-c501a7dbb9e1) for `TB0A5RNWEKW` (November 5, $250).
- [Gucci Ace crystal](https://www.gucci.com/us/en/pr/women/shoes-for-women/sneakers-for-women/womens-gucci-ace-crystal-sneaker-p-A00K1AFAHD09662) is a source for an online pre-launch, not a confirmed calendar date. Keep it out of the date-required release feed until the brand publishes a day.
- Sandbox email claims were exercised with a rollback-only transaction: an unconfirmed recipient was not eligible, repeat confirmation was deduplicated, a confirmed recipient was leased once for an hour-before alert, and unsubscribe prevented another claim. A separate test intercepted the email transport in memory to check destination, retry key and unsubscribe header. No external email was sent. Preview and local deployments refuse the email transport and signed confirmation actions even if fixture credentials are present.
- Sandbox social queue was also exercised with rollback-only fixtures: access control, one event per publish or feature, leased claims and isolation after a destination change. No network request or social post was made. Nothing was committed beyond the three reviewed release facts.

### Social handoff, no spend by default

1. Keep Admin → DropWatch → Social delivery disabled until there is a separately authorized destination, permitted account access and a verified no-cost plan. The existing outgoing connector accepts a supported Make or n8n Cloud HTTPS webhook. Self-hosted n8n is not supported by the current destination allowlist; do not change the allowlist or use a forwarding proxy just to make an unverified destination work.
2. Validate the workflow in a non-publishing branch using a synthetic `schemaVersion: 1` event. Use `eventId`/the HTTP `Idempotency-Key` to deduplicate retries, and read `captions.instagram`, `captions.facebook`, `captions.x` and `release.releaseUrl`. Do not carry subscriber information into a social payload. No dedicated paid node, paid host, vendor membership or card is part of this preparation.
3. Require a documented rights-approved `release.imageUrl` before sending an Instagram image; create a draft or skip that channel when there is no permitted asset. For Facebook, use the authorized Page and supported [Pages publishing API](https://developers.facebook.com/docs/pages-api/posts/); for Instagram, use an eligible account and [official content publishing flow](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing/). Account and destination permissions must be verified separately before any real post.
4. Keep X as manual copy unless an independently verified no-cost publishing route is authorized. [Official X API pricing](https://docs.x.com/x-api/getting-started/pricing) lists post creation as usage-priced, with a separate listed price for posts containing a URL. Don't attach a payment card, buy credits or enable auto-recharge to activate it.
