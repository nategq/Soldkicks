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

## Optional KicksDB Standard catalog

After the calendar/photos SQL above, run [the KicksDB SQL](../supabase/migrations/20261204001000_dropwatch_kicksdb.sql) in the same project. The daily production job skips KicksDB unless **KICKSDB_API_KEY** is configured as a server-only Vercel environment variable. The provider has [closed new KicksDB sign-ups](https://pckt.sh/blog/from-kicksdb-to-packet-whats-new); this integration uses an existing Standard U.S. key, not Packet credentials, and does not open accounts or enable billing. Existing keys may have other workloads using their quota. Keep provider overages off.

The importer uses the [Standard GOAT catalog](https://docs.kicks.dev/recipes/goat-get-product). It checks the near-term window daily and rotates through a saved month/page per brand across this year and next, Jordan first. It makes at most 12 requests per day, or 372 in a 31-day month, from this job. It imports only dated sneakers with an exact style code and only explicitly U.S./USD retail amounts when returned. It does not guarantee a release in every month. Provider-exclusive dates are labeled unconfirmed and are not sent as official alerts or social autofeeds. Official dates take precedence; an admin edit stops catalog date management for that record.

- Leave **DROPWATCH_KICKSDB_IMAGE_RIGHTS** unset unless SoldKicks has verified permission to publicly serve GOAT-origin studio photos. Set to `verified` once source-wide permission is documented. Enabled photos appear automatically without item-by-item review. A KicksDB key and its data terms are not, by themselves, proof of photo rights.
- Optionally set **DROPWATCH_LICENSED_RSS_PUBLISHERS** to a comma-separated list of exact publisher names for whom you have blanket rights to the images in those feeds: `Sneaker News`, `Nice Kicks`, `Sneaker Bar Detroit`, `Just Fresh Kicks`. No publisher is enabled by default. Exact-SKU photos from authorized publishers serve automatically when no eligible catalog photo is available. Photos from other publishers remain private unless individually cleared in Admin.
- Uploaded photos retain priority. The proxy limits URLs to known image hosts, checks JPEG/PNG/WebP bytes, and the cards use a placeholder if all sources fail. Do not add these images to outbound social feeds without separate rights.
