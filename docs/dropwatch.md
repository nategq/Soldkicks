# SoldKicks DropWatch™
Public calendar: /releases. Admin: open DropWatch in the existing admin dashboard.

- The calendar is US-only. Enter an Eastern launch date; specify an exact time only if the official source gives one. Rumors have no countdown or alert. Release time is stored as an absolute timestamp.
- Add or edit individual releases in the admin dashboard, including drafts, verified sources, priority and rights-cleared uploads. See product photos as optional rather than copying or hotlinking brand photos. Browse and shop on SoldKicks without leaving the calendar.
- The reviewed file src/data/dropwatch-approved.json is the first-party import feed. Add only administrator-approved release facts from official sources; include evidence by URL, no copied descriptions or external images. No scraping, unofficial APIs or retailer content syndication. Updates to this file go through GitHub review like application code. The production Vercel daily job imports it with a server-only credential; previews do not import.
- For a correction in the feed, increase that brand/SKU's revision. Keep one row per trimmed, case-normalized brand/SKU. Replays do nothing; dates that move are marked; priority, images, and publish settings of existing records are preserved. Remove aged-out entries from the JSON as needed; removing them from the feed does not remove their calendar pages. Disable obsolete announcements using the admin controls.
- Reminders are in-app. No card, paid email, text, or push integration is needed to follow. A reminder reflects the latest confirmed launch.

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
6. Check the six brand pages and month filters. A full calendar year means all **cataloged** records for that year, not every unpublished launch. The approved JSON is the source for releases and official dates; RSS is a discovery source for photos only, not confirmation or a yearly backfill.

The image endpoint accepts only a release UUID, never a supplied URL. It serves approved raster assets for published releases, refuses upstream redirects and oversized or unexpected content, and cards fall back cleanly if the image is unavailable.
