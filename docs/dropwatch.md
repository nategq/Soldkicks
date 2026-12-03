# SoldKicks DropWatch™
Public calendar: /releases. Admin: open DropWatch in the existing admin dashboard.

- The calendar is US-only. Enter an Eastern launch date; specify an exact time only if the official source gives one. Rumors have no countdown or alert. Release time is stored as an absolute timestamp.
- Add or edit individual releases in the admin dashboard, including drafts, verified sources, priority and rights-cleared uploads. See product photos as optional rather than copying or hotlinking brand photos. Browse and shop on SoldKicks without leaving the calendar.
- The reviewed file src/data/dropwatch-approved.json is the first-party import feed. Add only administrator-approved release facts from official sources; include evidence by URL, no copied descriptions or external images. No scraping, unofficial APIs or retailer content syndication. Updates to this file go through GitHub review like application code. The production Vercel daily job imports it with a server-only credential; previews do not import.
- For a correction in the feed, increase that brand/SKU's revision. Keep one row per trimmed, case-normalized brand/SKU. Replays do nothing; dates that move are marked; priority, images, and publish settings of existing records are preserved. Remove aged-out entries from the JSON as needed; removing them from the feed does not remove their calendar pages. Disable obsolete announcements using the admin controls.
- Reminders are in-app. No card, paid email, text, or push integration is needed to follow. A reminder reflects the latest confirmed launch.
