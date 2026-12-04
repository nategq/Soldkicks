begin;
set local lock_timeout='5s';

-- This editorial designation is set explicitly in the existing Admin dashboard.
alter table public.marketplace_profiles add column is_top_seller boolean not null default false;
grant select (is_top_seller) on public.marketplace_profiles to anon,authenticated;
revoke update (is_top_seller) on public.marketplace_profiles from anon,authenticated;

create function public.guard_top_seller_designation() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if current_user in ('anon','authenticated') then
    if tg_op='INSERT' then
      if new.is_top_seller then raise exception 'Top Seller designation is admin-managed' using errcode='42501'; end if;
    elsif old.is_top_seller is distinct from new.is_top_seller then
      raise exception 'Top Seller designation is admin-managed' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_top_seller_designation() from public,anon,authenticated;
create trigger guard_top_seller_designation before insert or update of is_top_seller on public.marketplace_profiles
  for each row execute function public.guard_top_seller_designation();

create index seller_open_storefront_timed_cards
  on public.sneaker_listings(seller_id,ends_at,id)
  where not is_official and status='active' and listing_type='timed_auction'
    and storefront_duration_seconds is not null;

-- A Top Seller uses their first turn for the soonest-ending open timed bid.
-- Further timed bids join later turns, alternating after fixed-price cards.
-- Other sellers never lose their first turn to an extra card.
create or replace function public.home_independent_sneakers(p_limit integer, p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  with fixed_leaders as (
    select distinct on (seller_id) id, seller_id, created_at
    from public.sneaker_listings
    where not is_official and status='active' and listing_type='buy_now'
    order by seller_id, created_at desc, id desc
  ), top_auctions as (
    select distinct on (l.seller_id) l.id,l.seller_id,l.created_at
    from public.sneaker_listings l join public.marketplace_profiles p on p.id=l.seller_id
    where p.is_top_seller and not l.is_official and l.status='active' and l.listing_type='timed_auction'
      and l.storefront_duration_seconds is not null
      and l.storefront_starts_at<=statement_timestamp() and l.ends_at>statement_timestamp()
    order by l.seller_id,l.ends_at,l.id
  ), seller_latest as (
    select coalesce(b.id,f.id) id,coalesce(f.seller_id,b.seller_id) seller_id,
      coalesce(f.created_at,b.created_at) created_at,
      coalesce(f.id,b.id) rank_id,b.id is not null as featured_timed
    from fixed_leaders f full join top_auctions b using (seller_id)
  ), leaders as materialized (
    select id,seller_id,featured_timed,
      row_number() over (order by created_at desc,rank_id desc) as seller_order
    from seller_latest order by created_at desc,rank_id desc limit 50
  ), head_count as (
    select count(*) as total from leaders
  ), candidates as (
    select leader.id,leader.seller_order,1::bigint as round,leader.featured_timed from leaders leader
    union all
    select extra.id,leader.seller_order,extra.round,extra.featured_timed
    from head_count cross join leaders leader
    cross join lateral (
      select upcoming.id,upcoming.featured_timed,
        1+row_number() over (order by upcoming.turn,upcoming.featured_timed) as round
      from (
        (select id,false as featured_timed,
          row_number() over (order by created_at desc,id desc)
            -case when leader.featured_timed then 0 else 1 end as turn
         from public.sneaker_listings
         where seller_id=leader.seller_id and not is_official and status='active' and listing_type='buy_now'
         order by created_at desc,id desc
         limit greatest(0,50-head_count.total)
         offset case when leader.featured_timed then 0 else 1 end)
        union all
        (select id,true as featured_timed,row_number() over (order by ends_at,id) as turn
         from public.sneaker_listings
         where leader.featured_timed and id<>leader.id and seller_id=leader.seller_id
           and not is_official and status='active' and listing_type='timed_auction'
           and storefront_duration_seconds is not null
           and storefront_starts_at<=statement_timestamp() and ends_at>statement_timestamp()
         order by ends_at,id
         limit greatest(0,50-head_count.total))
      ) upcoming
      order by upcoming.turn,upcoming.featured_timed
      limit greatest(0,50-head_count.total)
    ) extra
  ), page as (
    select id,seller_order,round,featured_timed
    from candidates order by round,seller_order
    limit greatest(0,least(coalesce(p_limit,50),50-greatest(0,coalesce(p_offset,0))))
    offset least(50,greatest(0,coalesce(p_offset,0)))
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id', l.id, 'seller_id', l.seller_id, 'brand', l.brand, 'model_name', l.model_name,
      'photo_urls', l.photo_urls, 'price_cents', l.price_cents, 'us_size', l.us_size, 'size_system', l.size_system,
      'product_category', l.product_category, 'apparel_size', l.apparel_size,
      'top_seller_bid', page.featured_timed, 'ends_at', l.ends_at, 'high_bid_cents', l.high_bid_cents,
      'seller', jsonb_build_object('username', p.username))
    order by page.round,page.seller_order),'[]'::jsonb)
  from page
  join public.sneaker_listings l on l.id=page.id
  join public.marketplace_profiles p on p.id=l.seller_id
$$;

commit;
