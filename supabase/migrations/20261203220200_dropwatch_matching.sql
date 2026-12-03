-- DropWatch matching reuses seller-entered/SmartScan SKU values without changing listings.
create index if not exists dropwatch_listing_brand_style_idx
  on public.sneaker_listings ((lower(btrim(brand))), (upper(btrim(style_code_sku))), created_at desc)
  where status = 'active' and listing_type in ('buy_now', 'timed_auction');

create index if not exists dropwatch_catalog_brand_style_idx
  on public.sneaker_catalog ((lower(btrim(brand))), (upper(btrim(style_code))))
  where review_status = 'approved';

create or replace function public.dropwatch_market_matches(p_brand text, p_style text)
returns table(id uuid, price_cents integer, us_size numeric, size_system text, listing_type text)
language sql stable security invoker set search_path = ''
as $$
  select l.id, coalesce(l.high_bid_cents, l.price_cents), l.us_size, l.size_system, l.listing_type
    from public.sneaker_listings l
   where l.status = 'active'
     and l.listing_type in ('buy_now', 'timed_auction')
     and (l.ends_at is null or l.ends_at > now())
     and btrim(p_style) <> ''
     and lower(btrim(l.brand)) = lower(btrim(p_brand))
     and upper(btrim(l.style_code_sku)) = upper(btrim(p_style))
   order by l.created_at desc, l.id desc
   limit 12
$$;

revoke all on function public.dropwatch_market_matches(text, text) from public;
grant execute on function public.dropwatch_market_matches(text, text) to anon, authenticated, service_role;

create or replace function public.dropwatch_catalog_match(p_brand text, p_style text)
returns boolean
language sql stable security invoker set search_path = ''
as $$
  select exists (
    select 1
      from public.sneaker_catalog c
     where c.review_status = 'approved'
       and btrim(p_style) <> ''
       and lower(btrim(c.brand)) = lower(btrim(p_brand))
       and upper(btrim(c.style_code)) = upper(btrim(p_style))
  )
$$;

revoke all on function public.dropwatch_catalog_match(text, text) from public, anon, authenticated;
grant execute on function public.dropwatch_catalog_match(text, text) to service_role;
