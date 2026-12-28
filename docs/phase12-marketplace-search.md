# Phase 12 — Full-catalog marketplace search / filter / pagination

Status: **implemented behind an opt-in flag; SQL candidate not applied.**
Nothing in this change alters the live marketplace by itself: the legacy
browse RPCs remain the default, and the new filters only refine the loaded
page client-side until the candidate RPC is applied *and* a caller sets
`BrowseOptions.serverSearch = true`.

## What changed

| File | Change |
| --- | --- |
| `src/lib/marketplace-filters.mjs` / `.d.mts` | Shared filter vocabulary + pure helpers: sort/condition lists, normalizers for brand/size/condition/price/sort, `normalizeMarketplaceFilters`, `hasMarketplaceFilters`, pagination helpers (`marketplacePageCount`, `marketplacePagination`). Client refinement (`applyMarketplaceFilters`) gains `minPriceCents` and case-insensitive brand/condition matching. |
| `src/lib/marketplace-browse.ts` | URL params `brand`, `size`, `condition`, `minPrice`, `maxPrice`, `sort` in `parseMarketplaceParams` + `marketplaceHref` round-trip; `BrowseOptions` extended; `loadMarketplaceSearch` (items + total count) and `serverSearch` gate in `loadMarketplaceCards`. |
| `supabase/release-candidates/soldkicks-phase12-marketplace-search.sql` | Candidate RPC `marketplace_search_items` + two supporting indexes. **Not applied; not a migration.** |
| `tests/phase12-marketplace-search.test.mjs` | Param parsing/href round-trip, legacy-vs-server RPC selection, total-count pagination, client refinement, static SQL contract. |

UI components were intentionally not touched; wiring the filter controls to
these URL params and flipping `serverSearch` is the follow-up step.

## URL parameters

Existing: `tab`, `category`, `type`, `footwear`, `q`, `page`.
New:

| Param | Values | Notes |
| --- | --- | --- |
| `brand` | free text, ≤64 chars | Case-insensitive exact match server-side; `all`/blank = any. Not whitelisted, so streetwear and future brands work. |
| `size` | number, half steps, 0.5–51 | Numeric `us_size`. US (≤16) and EU (≥36) ranges don't overlap, so one param is unambiguous. Sneakers only; ignored for streetwear (apparel sizes are text). |
| `condition` | `Deadstock`, `VNDS`, `Pre-Owned`, `Not specified` | Case-insensitive on input, canonicalized; anything else is dropped. |
| `minPrice` / `maxPrice` | dollars, e.g. `149.99` | Stored internally as integer cents (`minPriceCents`/`maxPriceCents`), clamped to the $10,000 listing cap; a reversed range is swapped. Compared against effective price `high_bid_cents ?? price_cents`. |
| `sort` | `featured` (default), `price-asc`, `price-desc`, `size-asc` | Same vocabulary as the existing client-side sort dropdown. |

Any filter (or non-featured sort) without an explicit `tab` lands on the
results (`sneakers`) tab, like `q` already did. `marketplaceHref` omits
defaults, so pre-Phase-12 URLs are byte-identical.

Known interaction: homepage brand links (`/marketplace?brand=Nike` etc. for
Jordan/Nike/Adidas/New Balance/ASICS) and `budget=under-150` are still
intercepted by the legacy `MarketplaceBrowse` branch in
`src/app/marketplace/page.tsx` before `parseMarketplaceParams` runs. Those
URLs do not reach this code until that branch is rewired; other brands do.

## Loading: the `serverSearch` gate

```ts
const options = parseMarketplaceParams(params, productionCategories);
// Default (serverSearch unset/false): legacy RPCs, filters NOT sent.
await loadMarketplaceCards(client, options);

// After the candidate SQL is applied and verified:
await loadMarketplaceCards(client, {...options, serverSearch: true});
// Or, when the UI needs real pagination:
const {items, totalCount, pageCount, hasNextPage} =
  await loadMarketplaceSearch(client, options);
```

Design choices:

- **Opt-in per call, default off.** No env var is read in the browse module;
  whoever wires the UI decides the flag source (env, rollout helper, …) and
  passes `serverSearch`. This keeps the candidate RPC unreachable until its
  SQL is live.
- **No silent fallback.** If `serverSearch` is on but the RPC is missing,
  the call throws. Falling back to the legacy RPCs would quietly return
  unfiltered results that look filtered.
- **Rows contract preserved.** Both loaders return up to `pageSize + 1` rows
  (24 + 1 probe on the results tab, 12 + 1 on preview), matching the
  existing grid's slice-and-probe pagination. `loadMarketplaceSearch`
  additionally returns `totalCount`/`pageCount`/`hasNextPage` from the RPC
  envelope, which stay correct even for an empty out-of-range page.
- `marketplacePagination(totalCount, page, pageSize)` is the shared count
  helper (clamps page into range; `null` total ⇒ `null` pageCount/hasNext,
  caller uses the probe row).

## Candidate RPC: `marketplace_search_items`

Signature (all filters nullable = unset):

```sql
marketplace_search_items(
  p_category text, p_type text, p_search text, p_brand text, p_size numeric,
  p_condition text, p_min_price_cents integer, p_max_price_cents integer,
  p_sort text, p_footwear_category text, p_limit integer, p_offset integer
) returns jsonb  -- {items: [...], total_count: bigint}
```

Semantics:

- **Eligibility** is the stricter union of `marketplace_rotated_items` and
  `production_marketplace_category_items`, plus explicit moderation/ban
  checks instead of relying on RLS alone: active `buy_now`/`timed_auction`,
  not ended, storefront start reached and not suppressed, `moderated_at`
  and `live_moderated_at` null, seller not banned, independent grouped
  variants in stock. `security invoker`, so RLS still applies.
- **Grouping:** filters apply to variant rows *before* grouping, then one
  card per `listing_group_id` (cheapest matching variant). A size filter
  therefore returns the exact size asked for, and `total_count` counts
  cards (groups), not variant rows.
- **Sorts:** `featured` keeps today's daily-rotated seller round-robin,
  computed within the filtered set. `price-*` sorts by the card's effective
  price; `size-asc` by `us_size` (meaningful for sneakers). Non-featured
  sorts end in `created_at desc, id desc`, so pages are stable.
- **Caps:** `p_limit` clamped to 0–25, `p_offset` to 0–100000, matching the
  existing browse RPC abuse caps. Invalid `p_category`/`p_type` match
  nothing (same as the legacy RPCs); invalid `p_sort` means `featured`.
- Items include `condition`, `created_at`, `ends_at`, `listing_group_id`,
  and `footwear_category` in addition to the existing card fields, so the
  condition filter no longer depends on data the browse RPCs never returned.
- Two partial indexes support the new paths (category/type/feed order and
  `lower(brand), us_size`) over active buy-now/timed listings.

### Prerequisites and rollout

The candidate's preflight raises and applies nothing unless present:
migrations through footwear sizing + moderation, **and** the
storefront-production release candidate (`footwear_category`,
`listing_group_id`, `variant_quantity`, `footwear_category_matches`).
Apply that candidate first under its own release gates; this file must not
be used to bypass them.

1. Apply `storefront-production.sql` (its own runbook), verify.
2. Apply `soldkicks-phase12-marketplace-search.sql` in a transaction
   (lock/statement timeouts are set in-file; on a large catalog, create the
   two indexes `CONCURRENTLY` beforehand).
3. Smoke-test the RPC read-only (guest + signed-in): each filter, each sort,
   grouped-size card, empty page with `total_count > 0`, streetwear ignoring
   `p_size`.
4. Only then enable the double gate: `SOLDKICKS_MARKETPLACE_SERVER_SEARCH=enabled`
   **and** `SOLDKICKS_MARKETPLACE_SEARCH_SQL=applied`
   (`marketplaceServerSearchReadiness` in `src/lib/homepage-brand-links.mjs`).
   Either flag alone keeps the legacy browse path, so flipping the feature
   flag before the SQL is mounted cannot break the marketplace. The
   homepage brand/budget links and the marketplace page already consume
   this gate.

Rollback: unset either gate flag (instant, app-side), then optionally
drop the function and indexes — exact statements are commented at the end of
the SQL file. The legacy RPCs are untouched throughout.

## Verification

`node --test tests/phase12-marketplace-search.test.mjs
tests/marketplace-filters.test.mjs tests/marketplace-toolbar.test.mjs`
covers parsing, href round-trip, RPC selection/arguments, pagination math,
and the static SQL contract. The SQL itself has **not** been executed
against Postgres in this change (no local Postgres/PGlite available);
step 3 above is required before enabling the flag.
