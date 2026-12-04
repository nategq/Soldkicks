-- Collapse public catalog rows before paginating. Keep RLS (security invoker),
-- and do not leak an unlisted size through a product group's representative.
create function public.seller_storefront_grouped_listing_ids(
  p_seller uuid, p_excluded uuid, p_limit integer, p_offset integer
) returns table(listing_id uuid)
language sql stable security invoker
set search_path = ''
as $$
  with excluded as (
    select l.listing_group_id from public.sneaker_listings l
    where l.seller_id = p_seller and l.id = p_excluded and not l.is_official
  ), visible as (
    select l.id, l.price_cents, l.created_at, l.listing_group_id
    from public.sneaker_listings l
    where l.seller_id = p_seller and not l.is_official and l.status = 'active'
      and (l.storefront_starts_at is null or l.storefront_starts_at <= statement_timestamp())
      and (l.listing_type = 'buy_now' or (l.listing_type = 'timed_auction' and l.ends_at > statement_timestamp()))
      and (l.listing_group_id is null or l.variant_quantity > 0)
      and l.id is distinct from p_excluded
      and (l.listing_group_id is null or l.listing_group_id is distinct from (select e.listing_group_id from excluded e))
  ), ranked as (
    select v.id,
      max(v.created_at) over(partition by v.listing_group_id,(case when v.listing_group_id is null then v.id end)) as group_at,
      row_number() over(
        partition by v.listing_group_id,(case when v.listing_group_id is null then v.id end)
        order by v.price_cents asc,v.created_at desc,v.id desc
      ) as group_rank
    from visible v
  )
  select r.id from ranked r where r.group_rank = 1
  order by r.group_at desc,r.id desc
  limit least(greatest(coalesce(p_limit, 24), 1), 200)
  offset least(greatest(coalesce(p_offset, 0), 0), 24000000);
$$;
revoke all on function public.seller_storefront_grouped_listing_ids(uuid,uuid,integer,integer) from public;
grant execute on function public.seller_storefront_grouped_listing_ids(uuid,uuid,integer,integer) to anon,authenticated;
