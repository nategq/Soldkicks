begin;
set local lock_timeout='5s';

-- Exclude future storefront drops, including for the signed-in owner.
create or replace function public.marketplace_rotated_items(
  p_category text, p_type text, p_search text, p_limit integer, p_offset integer
)
returns jsonb language sql stable security invoker set search_path='' as $$
  with eligible as materialized (
    select l.id, l.seller_id,
      row_number() over (partition by l.seller_id order by l.created_at desc, l.id desc) as seller_round
    from public.sneaker_listings l
    where l.status='active'
      and l.listing_type in ('buy_now','timed_auction')
      and (l.ends_at is null or l.ends_at > now())
      and (l.storefront_starts_at is null or l.storefront_starts_at <= now())
      and (p_type='all' or l.listing_type=p_type)
      and l.product_category=p_category
      and not exists (
        select 1 from regexp_split_to_table(left(coalesce(p_search,''),100),'\s+') as term(value)
        where strpos(lower(concat_ws(' ',l.brand,l.model_name,l.style_code_sku,l.condition)),lower(term.value))=0
          and term.value <> ''
      )
  ), sellers as (
    select seller_id, row_number() over (order by seller_id)-1 as slot,
      count(*) over () as seller_count
    from (select distinct seller_id from eligible) as distinct_sellers
  ), page as (
    select e.id,e.seller_round,
      -- Cyclic rather than random: the leading seller changes daily, so each gets first exposure.
      (s.slot+(timezone('UTC',now())::date-date '2000-01-01')) % s.seller_count as display_slot
    from eligible e join sellers s using (seller_id)
    order by e.seller_round,display_slot
    limit least(25,greatest(0,coalesce(p_limit,11)))
    offset least(100000,greatest(0,coalesce(p_offset,0)))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',l.id,'seller_id',l.seller_id,'is_official',l.is_official,
    'brand',l.brand,'model_name',l.model_name,'photo_urls',l.photo_urls,
    'price_cents',l.price_cents,'high_bid_cents',l.high_bid_cents,'listing_type',l.listing_type,
    'us_size',l.us_size,'size_system',l.size_system,'product_category',l.product_category,'apparel_size',l.apparel_size,
    'seller',case when p.id is null then null else jsonb_build_object('username',p.username) end
  ) order by page.seller_round,page.display_slot),'[]'::jsonb)
  from page join public.sneaker_listings l on l.id=page.id
  left join public.marketplace_profiles p on p.id=l.seller_id
$$;

revoke all on function public.marketplace_rotated_items(text,text,text,integer,integer) from public;
grant execute on function public.marketplace_rotated_items(text,text,text,integer,integer) to anon,authenticated;

commit;
