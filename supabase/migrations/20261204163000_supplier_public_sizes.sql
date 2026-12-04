begin;
set local lock_timeout='5s';

-- Keep the clothing variant size on the order even after a listing changes.
alter table public.orders add column listing_apparel_size text;
grant select (listing_apparel_size) on public.orders to authenticated;
create function public.snapshot_order_apparel_size()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  new.listing_apparel_size:=(select s.apparel_size from public.sneaker_listings s
    where s.id=new.listing_id and s.product_category='streetwear');
  return new;
end $$;
revoke all on function public.snapshot_order_apparel_size() from public,anon,authenticated;
create trigger snapshot_order_apparel_size before insert on public.orders
  for each row execute function public.snapshot_order_apparel_size();

create or replace function public.home_sneakers(p_official boolean, p_limit integer, p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id', l.id, 'seller_id', l.seller_id, 'brand', l.brand, 'model_name', l.model_name,
      'photo_urls', l.photo_urls, 'price_cents', l.price_cents, 'us_size', l.us_size, 'size_system', l.size_system,
      'product_category', l.product_category, 'apparel_size', l.apparel_size,
      'seller', jsonb_build_object('username', p.username))
    order by l.created_at desc, l.id desc), '[]'::jsonb)
  from (
    select candidates.id, candidates.created_at
    from (
      (select distinct on (seller_id) id, seller_id, created_at
       from public.sneaker_listings
       where not p_official and not is_official and status = 'active' and listing_type = 'buy_now'
       order by seller_id, created_at desc, id desc)
      union all
      (select id, seller_id, created_at from public.sneaker_listings
       where p_official and is_official and status = 'active')
    ) candidates
    order by created_at desc, id desc
    limit greatest(0,least(p_limit,201)) offset greatest(0,p_offset)
  ) page
  join public.sneaker_listings l on l.id = page.id
  join public.marketplace_profiles p on p.id = l.seller_id
$$;
create or replace function public.home_independent_sneakers(p_limit integer, p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  with seller_latest as (
    select distinct on (seller_id) id, seller_id, created_at
    from public.sneaker_listings
    where not is_official and status='active' and listing_type='buy_now'
    order by seller_id, created_at desc, id desc
  ), leaders as materialized (
    select id, seller_id, row_number() over (order by created_at desc, id desc) as seller_order
    from seller_latest order by created_at desc, id desc limit 50
  ), head_count as (
    select count(*) as total from leaders
  ), candidates as (
    select leader.id, leader.seller_order, 1::bigint as round from leaders leader
    union all
    select extra.id, leader.seller_order, extra.round
    from head_count cross join leaders leader
    cross join lateral (
      select id, row_number() over (order by created_at desc, id desc) as round
      from public.sneaker_listings
      where seller_id=leader.seller_id and not is_official and status='active' and listing_type='buy_now'
      order by created_at desc, id desc
      limit greatest(0,50-head_count.total) offset 1
    ) extra
  ), page as (
    select id, seller_order, round
    from candidates order by round, seller_order
    limit greatest(0,least(coalesce(p_limit,50),50-greatest(0,coalesce(p_offset,0))))
    offset least(50,greatest(0,coalesce(p_offset,0)))
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id', l.id, 'seller_id', l.seller_id, 'brand', l.brand, 'model_name', l.model_name,
      'photo_urls', l.photo_urls, 'price_cents', l.price_cents, 'us_size', l.us_size, 'size_system', l.size_system,
      'product_category', l.product_category, 'apparel_size', l.apparel_size,
      'seller', jsonb_build_object('username', p.username))
    order by page.round, page.seller_order), '[]'::jsonb)
  from page
  join public.sneaker_listings l on l.id=page.id
  join public.marketplace_profiles p on p.id=l.seller_id
$$;


commit;
