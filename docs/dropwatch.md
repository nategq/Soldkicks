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
- `RAPIDAPI_MONTHLY_REQUEST_BUDGET`: an integer between 12 and 38, no higher than the verified Basic quota. Confirm that the account's plan has a provider hard cap and does not allow billable overages before enabling. RapidAPI freemium enrollment can involve a card hold and usage charges, so do not enable it by default.

The adapter checks Eastern today through 60 days ahead, inclusive, for six brands with Jordan first. It requests only upcoming pages, and only requests page two when the first page indicates more coverage. The existing rolling 31-day budget reserves up to twelve attempts per run before requesting upstream data. Only products with exact dates/SKUs are imported; provider-only dates remain unconfirmed and are not pushed to social feeds. Coverage depends on the upstream data. Admin edits and confirmed dates take precedence.

- Set `DROPWATCH_RAPIDAPI_IMAGE_RIGHTS=verified` only once SoldKicks has documented permission to publicly serve the applicable studio photos through its proxy. No individual approval is then required.
- Set `DROPWATCH_LICENSED_RSS_PUBLISHERS` only for publishers whose images can lawfully be republished on SoldKicks under an applicable license (exact names: `Sneaker News`, `Nice Kicks`, `Sneaker Bar Detroit`, `Just Fresh Kicks`). Matches for those sources will publish automatically, with exact SKU validation. Other RSS candidates remain private unless individually cleared.
- Uploaded photos stay first. The proxy serves only allowed raster assets, and missing images degrade to the existing placeholder. Social photo permissions are separate.

### Pinto Studio StockX enrichment

The same RapidAPI app key may be used for both products, but the app must be subscribed to each independently. Do not activate either job with an exposed key. Once a replacement is saved privately in Vercel and the plans' independent hard limits are verified, set `DROPWATCH_RAPIDAPI_KEY_ROTATED=verified` along with the applicable budgets.

- `DROPWATCH_STOCKX_REQUEST_BUDGET` accepts 1–40 requests per rolling 31 days (independent of TG4). Leave it unset until the plan's provider hard cap and the applicable storage terms have been confirmed. Allow room for requests from the RapidAPI playground; do not use this app key for additional jobs.
- StockX rotates Jordan, Nike, adidas, Reebok, New Balance, ASICS and Gucci keyword pages (20 results per call). It caches successful records privately by brand and normalized exact SKU, or a private StockX ID when the SKU is absent. No generated identifier is displayed as a real SKU. A normalized model name is retained, but never joins two different exact SKUs. Same-brand unambiguous matches enrich existing releases without duplicating cards or overwriting a reviewed date.
- A StockX asset is stored and displayed automatically only when `DROPWATCH_STOCKX_IMAGE_RIGHTS=verified` under documented commercial rights. Data access is not a photo license. An independently licensed TG4 image or exact-SKU RSS image can serve as a fallback. Do not use article publication timestamps as launch dates or treat resale asks as MSRP.

StockX cache rows with a real style code, a valid launch date, and a canonical product URL can appear on the calendar as unconfirmed releases without waiting for an existing entry. Identity-only browse rows remain private. Re-filtering the cache makes no RapidAPI calls. Photo licensing is independent of publishing release facts, and providers may require a detail lookup for data missing from a browse response.

### Exact-SKU enrichment
The sync now uses the provider's product-by-style endpoint up to twice per scheduled run when sufficient quota is confirmed, selecting confirmed SKUs from Eastern today through 60 days ahead. The rolling target is 38% Jordan, 28% Nike and 34% other eligible brands; elapsed releases, already-cleared photos and recent attempts are skipped. Licensed cached images can qualify within the first 25 slots of each upcoming month. Existing archives and monthly manual-review slots remain intact. It ignores returned results whose brand or exact SKU differs, counts attempts before requesting, holds an attempted release for seven days, and never overwrites a confirmed date. A one-time test may reserve an extra exact call while respecting the configured rolling cap (hard app ceiling 40). Unlicensed image URL candidates are maintained privately and cannot display on public cards.

### DropWatch email reminders

Release reminders are free email only (no SMS) and require signed confirmation. Timed drops have reminders about 24 hours before, one hour before, and at drop time, subject to worker cadence and queue limits. Date-only releases get one message starting at 9 a.m. Eastern without suggesting that an official launch time is known. Release reminders link to the SoldKicks release page first, with no external retailer or map links in the email. The release page still offers the optional ZIP/GPS store locator. New reminder sign-ups do not collect ZIP; unsubscribing suppresses reminders and removes the saved address and any legacy ZIP.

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

### Consolidation check and RSS evidence boundary

The 45 reviewed feed records at baseline `1c60117` include every first-party record in all 29 reviewed historical DropWatch branches, unchanged. The older KicksDB/GOAT network adapter was superseded by the quota-gated The Sneaker Database integration; its historical migration remains available. Keep it inactive. Likewise, the original StockX browse-and-promote rotation was superseded by the scheduled, Jordan-first exact-SKU workflow. The old browse parser, guarded SQL and fixtures remain in the recovery source, but restoring automated discovery or publication is not part of consolidation. Calendar layouts, deduplicated model-and-colorway cards, retail links, saved follows, opt-in reminders and signed-up operator social tooling remain on the active branch.

RSS publisher permission is not proof that the image shows the correct release. An exact SKU in the image path or its alt/asset metadata can qualify for automatic publication in slots 1–25 only with documented publisher permission. A single-lead article match or a model-and-colorway match remains a private candidate for the existing individual approval view. The additive `20261205125000_dropwatch_rss_exact_publication.sql` installs a service-only RPC that verifies the candidate's release, image, article and publisher still agree and rechecks monthly rank in one SQL statement. This migration does not rewrite existing approvals or appearances. Until the new RPC is installed, discovery still stores candidates for manual approval and **does not fall back** to the old release-ID-only publisher. No provider, webhook, API key or photo rights flag is enabled by this change.

### No-send delivery verification for Draft #94

At `750a2b2` the draft retains the public calendar, release/brand/site account follows, separate verified opt-in for release email and the administrator social outbox. Brand/site follows are in-app; they do not enroll anyone in email. The new worker regression tests invoke the real email and social worker code against an in-memory database fixture and intercept every transport request (no provider request or public post). They cover Preview refusal, signed Cron access, consent and release rechecks, refusal/acceptance bookkeeping, retry identity, unsubscribe header, social destination/version and publication checks, and three-channel payload privacy.

A read-only check on December 5 found one active production DropWatch Cron job, last finished at 12:00 UTC, with 288 successful scheduler invocations and zero failed scheduler invocations in the previous 24 hours. This is not provider delivery: the DropWatch tables still showed zero active confirmed subscribers and zero sent alert jobs. Social had zero enabled destinations and zero sent jobs in both environments. The isolated Sandbox has no installed pg_cron worker; Preview deliberately does not send reminders or social posts. Do not enable a live destination, pay for publishing, or submit a real test email merely to change these counts.

The staged RSS exact-publication migration was absent from both hosted databases at this check. The application intentionally leaves candidates private if the new RPC is unavailable; the existing approved photos are not removed. Apply the additive migration only after separate approval for the named environment. Disposable PostgreSQL CI is separate from a hosted SQL apply.


### StockX quota ceiling and provider buffer

The StockX exact-SKU ledger reserves each call before requesting it and caps the combined automatic and manual allowance at 40 per rolling 31 Eastern calendar days. Missing key rotation or an explicit StockX budget pauses exact requests. The second scheduled call and requests after 30 need fresh provider evidence of the 40-call free hard limit. At the 40 setting a positive verified balance can use the last four; smaller budgets retain a four-call buffer. A depleted balance stops calls. Older identity tools keep their smaller limits. Keep the credential and photo-license gates, verify the individual subscription, and use a dedicated rotated key before enabling sync.

### Dec. 22, 2026: release facts and photo availability are separate

The reviewed feed now includes 12 newly verified U.S. exact-style/day/retail records for Dec. 22–30 and Jan. 5, 2027. The existing daily approved-feed importer preserves administrator publish/image choices, canonical brand/SKU deduplication and revision-based date corrections; when a confirmed date changes, update the existing row and increment its revision rather than inserting a second style. No new time, colorway, price or product photo was invented. A separate reported/official-announcement roadmap continues through February, March and fall 2027; precise release days, style codes and retail prices that have not been established are explicitly pending. Reported roadmap entries have no buy button or alert and are not imported as confirmed rows without exact identity and date evidence. Football cleats and region-limited/friends-and-family drops were not promoted without established eligibility.

Homepage and calendar display all published release facts independently of licensed image availability. The existing vetted upload/rights-gated proxy still controls real images; absent or failed photos use the existing placeholder. The main selected featured shelf preserves the existing 50% Jordan / 25% Nike / 25% other mix where available and displays selected dates chronologically. Remaining brand shelves keep Jordan/Nike priority and allow all verified cached future dates in chronological scroll order. The full calendar retains pagination and current/next-two-month navigation plus all published/reported future months beyond the provider discovery horizon. This does not alter the private monthly photo review workflow or its approval boundaries. TG4 already queries upcoming records in ascending date order; it now accepts all valid future records returned within its existing two-page-per-brand and rolling request/ledger limits, rather than discarding those beyond a local 60-day horizon. Incomplete brand coverage is reported when a second page still indicates more results or the remaining allowance prevents it. No exhaustive future-coverage promise. No provider key, photo-rights marker, paid quota, email or social setting changed. Verified data coverage depends on reviewed facts and existing authorized provider access, not every possible release. Returning to a long-open homepage refreshes the cache-backed page after 15 minutes; no recurring client provider poll is added.

The new exact rows are not visible in the confirmed DB calendar until the existing authorized approved-feed import occurs. The JSON is not rendered directly as a replacement for the published cache, because that could bypass administrator unpublishing. The dated/announced roadmap remains clearly separate.

Homepage cache lookup resilience: production reported an intermittent three-second read timeout. The homepage alone uses a shared six-second per-attempt signal; the first page may retry once only for identified timeout/network/transient service errors, with a fresh signal. Later pages remain single-attempt and earlier successful published cache rows are retained with the existing partial-error message. No stale/unpublished JSON fallback or additional sneaker-provider calls.

### Dec. 26, 2026: Phase 1 feed extension, 9:30 a.m. secondary check, photo provenance

- Approved feed extended from 57 to 64 records with official-source U.S. facts only: New Balance 983 `U9837DI` (Jan 1, 2027, $159.99), PUMA All-Pro NITRO 2.5 Seasonal `314809_01` and Neon `314764_01` (Jan 1, $135), PUMA Speedcat Year of the Goat `410366_01` (Jan 1, $110), Nike Blazy Canvas `IZ5398-200` (Jan 8, $105), Air Jordan 14 Retro "Chartreuse" `IX0206-001` (Jan 9, $215, promoted from the reported roadmap after Nike US published the launch page), and PUMA x ANOTHER COTTON LAB Deviate Pure NITRO `315058_01` (Jan 29, $160). Each record carries its official evidence URL; no external image URLs or copied descriptions. The feed now reaches Jan 29, 2027.
- Correction: New Balance Made in UK 991V1 Tweed Luxe Leather `M991HT1` moved from Dec 21 to Dec 30, 2026 (10:00 a.m. ET) per the official New Balance product page and launch calendar; same row, revision incremented to 2.
- Reported roadmap: the Chartreuse entry was removed on promotion to confirmed; three reported January Jordans were added with named reporting sources and permanent vote IDs — Air Jordan 4 "Spotlight" `HV0823-002` (reported Jan 15, $220; some outlets list $215), Air Jordan 3 "Utility" `IX0198-001` (reported Jan 16, $215), Air Jordan 12 "Obsidian" `CT8013-401` (reported Jan 23, $215). Reported entries remain unconfirmed: no buy button, no alert, not imported as confirmed without official exact identity/date evidence.
- Secondary check: a second Vercel cron runs `/api/cron/dropwatch?check=secondary` at `30 14 * * *` UTC. Vercel cron schedules are UTC-only, so this is 9:30 a.m. Eastern in standard time (EST) and 10:30 a.m. Eastern during daylight time (EDT); likewise the primary `0 9 * * *` UTC run is 4:00 a.m. EST / 5:00 a.m. EDT. The secondary check is deliberately cheap and idempotent: it re-imports the approved feed, syncs reported-release votes, and runs RSS photo discovery/autopublish, but it never calls the RapidAPI Sneaker Database or StockX providers (status `skipped-secondary-check`), so it cannot double-spend the daily/rolling provider budgets claimed by the primary run. If a true 9:30 a.m. ET year-round check is required, the UTC schedule would need seasonal adjustment or an external timezone-aware scheduler; that change is not made here.
- Photo provenance is recorded in [dropwatch-photo-provenance.md](dropwatch-photo-provenance.md): per-source rights basis (owner confirmed documented RapidAPI/StockX permission on 2026-12-26), display gates, and the 0-of-6 upcoming-photo baseline. `DROPWATCH_LICENSED_RSS_PUBLISHERS` remains unset; RSS candidates without a documented publisher license stay private/manual-approval only. Photos themselves depend on the scheduled sync and rights flags, not on this record.

### Dec. 27, 2026: Nike confirmed-feed expansion, Jordan January stays reported

- Approved feed extended from 64 to 69 records, all Nike, each with an official Nike evidence URL and no external image URLs: Air DT Proto '92 x Well Off Forever `JF7593-100` (Dec 30, 2026, 10:00 a.m. ET, $180, Nike SNKRS launch page); Apex `IU2397-001` and Apex (Women's) `IU2396-001` (Jan 7, 2027, $360 — Nike's official Apex page confirms January 2027 and $360, authorized running retailers list the exact Jan 7 date, style codes and colorway); Mind 001 `HQ4307-001` and `HQ4307-103` (Jan 7, 2027, $95 — Nike product pages confirm style, colorway and price, authorized-retailer/SNKRS-feed calendars list the exact date). Date-only records carry no invented launch time. January confirmed Nike supply rises from 1 to 5 once the daily import runs; the Apex reported-roadmap entry was removed on promotion.
- Reported roadmap: Kobe Air Force 1 Low "Dark Grey" `IB0018-008` (reported Jan 2, $125) and Caitlin 1 "3x Black" `IH7423-001` (reported Jan 5, $140; some outlets list Jan 28 / $150, so it stays reported) added with named sources and permanent vote IDs.
- Not promoted: January Jordans (AJ8 "Hornets" `JF9225-001`, AJ4 "Spotlight" `HV0823-002`, AJ3 "Utility" `IX0198-001`, AJ12 "Obsidian" `CT8013-401`) have no Nike US launch page yet — non-US SNKRS listings and outlet reports do not confirm a U.S. date/price for this US-only calendar, so they remain reported. Vaporposite Pro `JF3430-001` (Jan 15, $200, official SNKRS page) is a football cleat and was not promoted, per the cleat precedent above. Air Max 95 Big Bubble "Dalmatian" `JA6021-001` has conflicting reported U.S. dates and stays out until Nike posts a U.S. date.
- Photo supply for the new records follows the existing path only: exact-SKU StockX/TG4 candidates under the documented rights gates and budget caps, RSS candidates private without a publisher license, or admin-attested uploads. No Nike product imagery is copied or hotlinked.

### Dec. 27, 2026 (evening): Mind 001 colorway completion, Jordan reported additions

- Approved feed extended from 69 to 73 records with four Nike Mind 001
  colorways for Jan. 7, 2027 at $95, each with its official Nike US product
  page confirming style code, colorway and price, and the exact Jan. 7 date
  from SNKRS-feed calendars (Just Drops, updated Dec. 27, 2026 1:31 p.m. ET)
  and authorized-retailer launch calendars: `HQ4307-003` Light Smoke
  Grey/Photon Dust/Hyper Crimson/Chrome, `HQ4307-702` Lemon Twist/Electric
  Green/Metallic Platinum (Hibbett calendar Jan. 7, 10 a.m. ET), women's
  `HQ4309-001` Black/Hyper Crimson/White/Chrome and women's `HQ4309-602`
  Neo Pink/White/Pink Spell. Date-only records; no launch time stored.
  January confirmed Nike supply rises from 5 to 9 once the daily import runs.
- Not promoted: Mind 001 SE `IX5079-001` (reported price/date conflict:
  $95 Jan. 7 vs $105 Jan. 1/Feb. 28) and Air Max 95 Big Bubble "Dalmatian"
  `JA6021-001` (conflicting reported U.S. dates) stay out until Nike posts a
  consistent U.S. date/price. January Jordans still have no Nike US launch
  page, so none were promoted to confirmed.
- Reported roadmap: PSG x Air Jordan 5 "Off White" `JU4907-100` (reported
  Jan. 16, $215) and Air Jordan 4 "Musik" `JA8136-200` (reported Jan. 30,
  $230) added with two named reporting sources each and permanent vote IDs.
  Reported entries remain unconfirmed: no buy button, no alert.
- Photos: no change. The rolling StockX ledger was at its 30/30 budget cap,
  so no further exact-SKU captures were made; RSS candidates without a
  documented publisher license stay private. New records display
  "Photo pending" until a verified-rights exact-SKU photo is captured within
  budget or an admin-attested upload is provided. Featured 50/25/25 remains
  supply-limited (upcoming confirmed Jordan supply is still 1).

### Dec. 27, 2026 (late): Mind 001 SE promoted on official evidence

- Approved feed extended from 73 to 74 records with women's Nike Mind 001
  SE `IX5079-001` Platinum Tint/Photon Dust/Black/Metallic Platinum for
  Jan. 7, 2027 at $95. The earlier price/date conflict is resolved by
  Nike's own US product page (style code, colorway and $95 confirmed
  Dec. 27) plus the SNKRS-feed calendar listing Jan. 7, $95 (Just Drops,
  updated Dec. 27, 2026 2:23 p.m. ET); stale $105 / Jan. 1 / Feb. 28
  retailer reports are superseded. Date-only record; no launch time
  stored. January confirmed Nike supply rises from 9 to 10 once the daily
  import runs. This completes SNKRS-feed coverage through Jan. 15 except
  the Vaporposite Pro cleat (excluded by precedent); January Jordans
  still have no Nike US launch page, so confirmed Jordan supply stays 1
  and featured 50/25/25 remains Jordan-supply-limited.
- Photos: no change and none publishable today. Rolling StockX ledger
  verified 30/30 (oldest in window Dec. 3, relief ~Jan. 3), TG4 budget
  ledger still 0 reserved, 7 RSS candidates remain private without a
  documented publisher license, and zero StockX catalog entries match
  imageless upcoming releases, so the admin-approval path has nothing
  verified-rights to publish. New record displays "Photo pending" until
  a verified-rights exact-SKU photo is captured within budget or an
  admin-attested upload is provided.
