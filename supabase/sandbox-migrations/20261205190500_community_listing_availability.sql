-- Authentication-bound availability check; do not add this data to realtime events.
begin;
create function public.community_available_listing_ids(p_ids uuid[])
returns uuid[]
language sql stable security definer set search_path='' as $$
 select case when coalesce(cardinality(p_ids),0) not between 1 and 100
   or not soldkicks_community_private.allowed((select auth.uid()),false) then '{}'::uuid[]
 else coalesce((
   select array_agg(l.id order by l.id)
   from public.sneaker_listings l
   where l.id=any(p_ids) and l.status='active' and l.listing_type='buy_now'
     and l.model_name not like 'Sandbox QA %' and l.model_name not like 'Sandbox Grouped QA %'
     and l.moderated_at is null and l.live_moderated_at is null
     and (l.storefront_starts_at is null or l.storefront_starts_at<=statement_timestamp())
     and (l.ends_at is null or l.ends_at>statement_timestamp())
     and not coalesce(public.marketplace_account_is_banned(l.seller_id),false)
     and not coalesce(public.marketplace_user_trade_restricted(l.seller_id),false)
     and ((l.is_official and exists (
       select from public.official_inventory i where i.listing_id=l.id and i.enabled and i.available_units>0
     )) or (not l.is_official and (l.listing_group_id is null or l.variant_quantity>0)))
 ),'{}'::uuid[]) end
$$;
revoke execute on function public.community_available_listing_ids(uuid[]) from public,anon;
grant execute on function public.community_available_listing_ids(uuid[]) to authenticated;
commit;
