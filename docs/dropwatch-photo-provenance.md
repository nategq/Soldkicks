# DropWatch™ photo provenance record

Last reviewed: 2026-12-26 (Phase 1). This is a record of photo sources and
rights basis; it does not itself grant rights and does not change any
environment flag. Only authentic, commercially authorized, exact-SKU product
photographs may display. AI-generated sneaker images are never used as
authentic product photographs. No unauthorized or misleading substitutes.

Baseline at review: 0 of 6 upcoming confirmed releases (2026-12-26 onward)
had an approved photo; cards showed "Photo pending". Photo display depends on
the daily sync plus the rights flags below — this record does not turn photos
on by itself.

| Source | What it supplies | Rights basis | Display gate | Status |
| --- | --- | --- | --- | --- |
| The Sneaker Database via RapidAPI (TG4) | Exact-SKU studio product photos matched by brand + style code | Owner confirmed documented permission on 2026-12-26; key rotated, subscription hard cap verified | `DROPWATCH_RAPIDAPI_IMAGE_RIGHTS=verified` plus sync gates/budget (`DROPWATCH_RAPIDAPI_KEY_ROTATED`, `DROPWATCH_TG4_FREE_HARD_CAP_VERIFIED`, `RAPIDAPI_MONTHLY_REQUEST_BUDGET`) | Sync gates enabled in Vercel production 2026-12-26; first scheduled run 2026-12-27 09:00 UTC, verification scheduled separately |
| Pinto Studio StockX enrichment via RapidAPI | Exact-SKU product photos for matched releases | Owner confirmed documented permission on 2026-12-26; independent subscription hard cap | `DROPWATCH_STOCKX_IMAGE_RIGHTS=verified` plus `DROPWATCH_STOCKX_REQUEST_BUDGET` and source-license confirmation | Same as above |
| Licensed RSS publishers | Exact-SKU article images from named publishers only | Per-publisher license; RSS alone confers no rights | `DROPWATCH_LICENSED_RSS_PUBLISHERS` (exact names only) — **not set**; do not set without documented per-publisher permission | Candidates stay private / manual approval only |
| RSS photo candidates (unlicensed) | Discovery candidates for admin review | No republication rights assumed | Individual admin approval in Admin → DropWatch after inspecting exact colorway/style and permission | Private until approved |
| Administrator uploads | Rights-cleared photos uploaded by admin | Admin attests permission at upload; uploads take priority | Stored approved asset served via release-UUID image endpoint | Available |

Rules that stay in force:

- Exact brand + SKU/colorway match required; a similar shoe is not a substitute.
- Provider data access is not a photo license; each source needs its own
  documented commercial rights before its gate is set to `verified`.
- Social-post photo permissions are separate from calendar display.
- Removing an approved photo can take up to 15 minutes to clear the image cache.
