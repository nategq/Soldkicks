begin;
set local lock_timeout = '5s';

alter table public.marketplace_profiles
  add column store_name text check (char_length(trim(store_name)) between 1 and 60),
  add column store_tagline text check (char_length(trim(store_tagline)) between 1 and 120),
  add column store_accent text check (store_accent in ('blue','orange','navy','plum','emerald')),
  add column store_banner_path text check (
    split_part(store_banner_path,'/',1) = id::text
    and store_banner_path ~ '^[0-9a-f-]{36}/storefront/[0-9a-f-]{36}\.(jpg|png|webp)$'
  );
grant select (store_name,store_tagline,store_accent,store_banner_path)
  on public.marketplace_profiles to anon, authenticated;

create index live_streams_feed_order on public.live_streams(created_at desc,id desc)
  where status='live';

create index storefront_page_views on public.page_views(path,viewed_at,session_id)
  where path like '/sellers/%';

create function public.my_storefront_stats()
returns table(visiting_sessions bigint,paid_sales bigint)
language sql stable security definer set search_path='' as $$
  select
    (select count(distinct v.session_id) from public.page_views v
     where v.path like '/sellers/%' and v.path='/sellers/'||owner.id::text
       and v.viewed_at>=now()-interval '30 days'),
    (select count(*) from public.orders o
     where o.seller_id=owner.id and not o.is_official
       and o.status in ('paid','awaiting_shipment','shipped','delivered')
       and coalesce(o.payment_livemode,left(o.stripe_session_id,8)='cs_live_') is true
       and not exists (select 1 from public.refund_cases f where f.order_id=o.id and f.status='Refunded'))
  from (select auth.uid() as id) owner where owner.id is not null
$$;
revoke all on function public.my_storefront_stats() from public, anon, authenticated;
grant execute on function public.my_storefront_stats() to authenticated;

commit;
