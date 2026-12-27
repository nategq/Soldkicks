-- SoldKicks Phase 12 full-catalog marketplace search candidate. NOT APPLIED.
--
-- Defines public.marketplace_search_items(...): one RPC that searches the
-- whole eligible catalog (not just a loaded page) by category, listing type,
-- free text, brand, size, condition, effective-price range, footwear
-- category and sort, returning a jsonb envelope {items, total_count}.
-- total_count counts matching listing groups (a grouped variant set is one
-- card), so callers can render real pagination.
--
-- Prerequisites (preflight raises, applying nothing, when missing):
--   * migrations through footwear sizing + listing/live moderation
--     (product_category, apparel_size, footwear_sizing, moderated_at,
--      live_moderated_at, is_official, storefront_starts_at,
--      storefront_start_is_suppressed, marketplace_account_is_banned);
--   * the storefront-production release candidate
--     (footwear_category, listing_group_id, variant_quantity,
--      footwear_category_matches). Apply that candidate first; this file
--     must not be used to bypass its release gates.
--
-- Rollout: apply in a transaction, verify, and only then enable the app
-- flag (BrowseOptions.serverSearch). Until then the app keeps using
-- marketplace_rotated_items / production_marketplace_category_items and the
-- new URL filters only refine the loaded page client-side. There is no
-- silent fallback if this RPC is missing: enabling the flag early fails
-- loudly instead of returning unfiltered results.
--
-- Eligibility mirrors the stricter of the two existing browse RPCs and adds
-- moderation/ban checks explicitly instead of relying on RLS alone:
-- active buy_now/timed_auction, not ended, storefront start reached and not
-- suppressed, not moderated (listing or live), seller not banned, and
-- independent grouped variants must have stock. Security invoker, so RLS
-- still applies on top.
--
-- Filter semantics:
--   * p_brand / p_condition: case-insensitive exact match; null, '' or
--     'all' means any. Unknown condition values simply match nothing.
--   * p_size: numeric us_size; sneakers only (streetwear uses apparel_size
--     text and ignores p_size). US (<=16) and EU (>=36) ranges do not
--     overlap, so one numeric parameter is unambiguous. Grouped variants
--     are filtered before grouping, so the returned card is the exact size
--     asked for.
--   * p_min_price_cents / p_max_price_cents: effective price
--     coalesce(high_bid_cents, price_cents), inclusive; a reversed range is
--     swapped. Null means unbounded.
--   * p_sort: 'featured' (daily-rotated seller round-robin, as today),
--     'price-asc', 'price-desc', 'size-asc'; anything else is 'featured'.
--     Non-featured sorts are fully deterministic (id tie-break) so pages
--     do not overlap or skip rows between requests.
--   * p_limit is clamped to 0..25 and p_offset to 0..100000, matching the
--     existing browse RPC abuse caps (24 results + 1 probe row).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '45s';

do $preflight$ begin
  if exists (
    select 1 from (values
      ('product_category'), ('apparel_size'), ('footwear_sizing'),
      ('moderated_at'), ('live_moderated_at'), ('is_official'),
      ('storefront_starts_at'), ('footwear_category'),
      ('listing_group_id'), ('variant_quantity')
    ) as required(column_name)
    where not exists (
      select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'sneaker_listings'
        and c.column_name = required.column_name
    )
  ) or to_regprocedure('public.storefront_start_is_suppressed(uuid)') is null
    or to_regprocedure('public.marketplace_account_is_banned(uuid)') is null
    or to_regprocedure('public.footwear_category_matches(text,text)') is null then
    raise exception 'Phase 12 marketplace search prerequisites missing: apply migrations and the storefront-production candidate first';
  end if;
end $preflight$;

-- Support the new filter/sort paths over the eligible slice. Small catalog:
-- plain (non-concurrent) creation inside this transaction is acceptable;
-- on a large catalog, create these CONCURRENTLY outside a transaction first
-- and this file becomes a no-op for them.
create index if not exists sneaker_listings_marketplace_search_feed
  on public.sneaker_listings (product_category, listing_type, created_at desc, id desc)
  where status = 'active' and listing_type in ('buy_now', 'timed_auction');
create index if not exists sneaker_listings_marketplace_search_brand_size
  on public.sneaker_listings (lower(brand), us_size)
  where status = 'active' and listing_type in ('buy_now', 'timed_auction');

create or replace function public.marketplace_search_items(
  p_category text,
  p_type text,
  p_search text,
  p_brand text,
  p_size numeric,
  p_condition text,
  p_min_price_cents integer,
  p_max_price_cents integer,
  p_sort text,
  p_footwear_category text,
  p_limit integer,
  p_offset integer
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with bounds as (
    select
      case when p_min_price_cents is not null and p_max_price_cents is not null
        then least(p_min_price_cents, p_max_price_cents) else p_min_price_cents end as min_cents,
      case when p_min_price_cents is not null and p_max_price_cents is not null
        then greatest(p_min_price_cents, p_max_price_cents) else p_max_price_cents end as max_cents,
      case when p_sort in ('price-asc', 'price-desc', 'size-asc') then p_sort
        else 'featured' end as sort
  ), matching as materialized (
    -- Every eligible row matching all filters, before variant grouping.
    select l.*
    from public.sneaker_listings l, bounds b
    where l.status = 'active'
      and l.listing_type in ('buy_now', 'timed_auction')
      and (p_type = 'all' or l.listing_type = p_type)
      and l.product_category = p_category
      and (l.ends_at is null or l.ends_at > now())
      and (l.storefront_starts_at is null or l.storefront_starts_at <= now())
      and not public.storefront_start_is_suppressed(l.id)
      and l.moderated_at is null
      and l.live_moderated_at is null
      and not public.marketplace_account_is_banned(l.seller_id)
      and (l.is_official or l.variant_quantity is null or l.variant_quantity > 0)
      and (p_category <> 'sneakers'
        or public.footwear_category_matches(l.footwear_category, p_footwear_category))
      and (p_brand is null or btrim(p_brand) = '' or lower(btrim(p_brand)) = 'all'
        or lower(l.brand) = lower(btrim(p_brand)))
      and (p_size is null or p_category <> 'sneakers' or l.us_size = p_size)
      and (p_condition is null or btrim(p_condition) = '' or lower(btrim(p_condition)) = 'all'
        or lower(l.condition) = lower(btrim(p_condition)))
      and (b.min_cents is null or coalesce(l.high_bid_cents, l.price_cents) >= b.min_cents)
      and (b.max_cents is null or coalesce(l.high_bid_cents, l.price_cents) <= b.max_cents)
      and not exists (
        select 1 from regexp_split_to_table(left(coalesce(p_search, ''), 100), '\s+') as term(value)
        where strpos(lower(concat_ws(' ', l.brand, l.model_name, l.style_code_sku, l.condition)), lower(term.value)) = 0
          and term.value <> ''
      )
  ), cards as materialized (
    -- One card per listing group: the cheapest matching variant (when a
    -- size/price filter is set, only matching variants reach this point).
    select distinct on (coalesce(m.listing_group_id, m.id)) m.*
    from matching m
    order by coalesce(m.listing_group_id, m.id),
      coalesce(m.high_bid_cents, m.price_cents), m.price_cents, m.id
  ), ranked as (
    select c.*,
      count(*) over () as total_count,
      row_number() over (partition by c.seller_id order by c.created_at desc, c.id desc) as seller_round
    from cards c
  ), sellers as (
    select seller_id, row_number() over (order by seller_id) - 1 as slot,
      count(*) over () as seller_count
    from (select distinct seller_id from ranked) as distinct_sellers
  ), page as (
    select r.*,
      -- Cyclic rather than random: the leading seller changes daily, so each
      -- gets first exposure (same rotation as the existing browse RPCs).
      (s.slot + (timezone('UTC', now())::date - date '2000-01-01')) % s.seller_count as display_slot
    from ranked r join sellers s using (seller_id), bounds b
    order by
      case when b.sort = 'price-asc' then coalesce(r.high_bid_cents, r.price_cents) end asc nulls last,
      case when b.sort = 'price-desc' then coalesce(r.high_bid_cents, r.price_cents) end desc nulls last,
      case when b.sort = 'size-asc' then r.us_size end asc nulls last,
      case when b.sort = 'featured' then r.seller_round end asc nulls last,
      case when b.sort = 'featured'
        then (s.slot + (timezone('UTC', now())::date - date '2000-01-01')) % s.seller_count end asc nulls last,
      r.created_at desc, r.id desc
    limit least(25, greatest(0, coalesce(p_limit, 25)))
    offset least(100000, greatest(0, coalesce(p_offset, 0)))
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', page.id, 'seller_id', page.seller_id, 'is_official', page.is_official,
        'listing_group_id', page.listing_group_id,
        'brand', page.brand, 'model_name', page.model_name, 'photo_urls', page.photo_urls,
        'price_cents', page.price_cents, 'high_bid_cents', page.high_bid_cents,
        'listing_type', page.listing_type, 'condition', page.condition,
        'us_size', page.us_size, 'size_system', page.size_system,
        'footwear_sizing', page.footwear_sizing, 'footwear_category', page.footwear_category,
        'product_category', page.product_category, 'apparel_size', page.apparel_size,
        'ends_at', page.ends_at, 'created_at', page.created_at,
        'seller', case when p.id is null then null
          else jsonb_build_object('username', p.username) end
      ) order by
        case when b.sort = 'price-asc' then coalesce(page.high_bid_cents, page.price_cents) end asc nulls last,
        case when b.sort = 'price-desc' then coalesce(page.high_bid_cents, page.price_cents) end desc nulls last,
        case when b.sort = 'size-asc' then page.us_size end asc nulls last,
        case when b.sort = 'featured' then page.seller_round end asc nulls last,
        case when b.sort = 'featured' then page.display_slot end asc nulls last,
        page.created_at desc, page.id desc)
      from page cross join bounds b
      left join public.marketplace_profiles p on p.id = page.seller_id
    ), '[]'::jsonb),
    -- Total matching groups, reported even when the requested page is empty.
    'total_count', coalesce((select max(total_count) from ranked), 0)
  )
$$;

revoke all on function public.marketplace_search_items(
  text, text, text, text, numeric, text, integer, integer, text, text, integer, integer
) from public;
grant execute on function public.marketplace_search_items(
  text, text, text, text, numeric, text, integer, integer, text, text, integer, integer
) to anon, authenticated, service_role;

commit;

-- Rollback (manual, only after disabling BrowseOptions.serverSearch):
--   drop function if exists public.marketplace_search_items(
--     text, text, text, text, numeric, text, integer, integer, text, text, integer, integer);
--   drop index if exists public.sneaker_listings_marketplace_search_feed;
--   drop index if exists public.sneaker_listings_marketplace_search_brand_size;
