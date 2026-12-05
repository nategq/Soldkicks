begin;
set local lock_timeout='5s';

-- Buyer personalization stays private, independent of public analytics and seller activity.
create table public.buyer_feed_preferences (
  buyer_id uuid primary key references auth.users(id) on delete cascade,
  category text check (category in ('men','women','kids')),
  preferred_us_size numeric(4,1),
  track_store_views boolean not null default true,
  constraint buyer_preference_size check (preferred_us_size is null or (
    category is not null and mod(preferred_us_size*2,1)=0 and (
      (category='kids' and preferred_us_size between 4 and 7) or
      (category in ('men','women') and preferred_us_size between 3.5 and 16)
    )))
);
create table public.buyer_seller_affinity (
  buyer_id uuid not null references auth.users(id) on delete cascade,
  seller_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  favorite_since timestamptz,
  view_count bigint not null default 0 check (view_count>=0),
  last_viewed_at timestamptz,
  primary key (buyer_id,seller_id),
  check (buyer_id<>seller_id)
);
create index buyer_affinity_seller_idx on public.buyer_seller_affinity(seller_id);
create index buyer_affinity_favorites_idx on public.buyer_seller_affinity(buyer_id,favorite_since desc,seller_id) where favorite_since is not null;
create index buyer_affinity_top_idx on public.buyer_seller_affinity(buyer_id,view_count desc,last_viewed_at desc,seller_id) where view_count>0;

alter table public.buyer_feed_preferences enable row level security;
alter table public.buyer_seller_affinity enable row level security;
revoke all on public.buyer_feed_preferences,public.buyer_seller_affinity from public,anon,authenticated;
grant select on public.buyer_feed_preferences,public.buyer_seller_affinity to authenticated;
create policy read_own_feed_preference on public.buyer_feed_preferences for select to authenticated using (buyer_id=(select auth.uid()));
create policy read_own_seller_affinity on public.buyer_seller_affinity for select to authenticated using (buyer_id=(select auth.uid()));

create function public.save_buyer_feed_preference(p_category text,p_us_size numeric,p_track boolean) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();
begin
  if me is null then raise exception 'Sign in required' using errcode='42501'; end if;
  if p_us_size is not null and mod(p_us_size*2,1)<>0 then raise exception 'Invalid size' using errcode='22023'; end if;
  insert into public.buyer_feed_preferences(buyer_id,category,preferred_us_size,track_store_views)
    values(me,p_category,p_us_size,p_track)
    on conflict (buyer_id) do update set category=excluded.category,preferred_us_size=excluded.preferred_us_size,track_store_views=excluded.track_store_views;
  if not p_track then
    update public.buyer_seller_affinity set view_count=0,last_viewed_at=null where buyer_id=me and favorite_since is not null and view_count>0;
    delete from public.buyer_seller_affinity where buyer_id=me and favorite_since is null;
  end if;
end
$$;

-- Only stores with a seller identity or a published public listing count.
create function public.buyer_visible_seller(p_seller uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.marketplace_profiles p where p.id=p_seller and (
      p.seller_verified or exists (
        select 1 from public.sneaker_listings l where l.seller_id=p.id and not l.is_official and
          l.status='active' and l.listing_type in ('buy_now','timed_auction') and
          (l.storefront_starts_at is null or l.storefront_starts_at<=statement_timestamp()) and
          (l.ends_at is null or l.ends_at>statement_timestamp())
      )
    )
  )
$$;

create function public.set_buyer_seller_favorite(p_seller uuid,p_favorite boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid();
begin
  if me is null or me=p_seller then raise exception 'Not allowed' using errcode='42501'; end if;
  if p_favorite then
    if not public.buyer_visible_seller(p_seller) then raise exception 'Store unavailable' using errcode='22023'; end if;
    insert into public.buyer_seller_affinity as a(buyer_id,seller_id,favorite_since)
      values(me,p_seller,statement_timestamp())
      on conflict (buyer_id,seller_id) do update set favorite_since=coalesce(a.favorite_since,excluded.favorite_since);
    return true;
  end if;
  update public.buyer_seller_affinity set favorite_since=null where buyer_id=me and seller_id=p_seller and favorite_since is not null;
  delete from public.buyer_seller_affinity where buyer_id=me and seller_id=p_seller and view_count=0 and favorite_since is null;
  return false;
end
$$;

create function public.record_buyer_seller_visit(p_seller uuid) returns void
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); tracking boolean;
begin
  if me is null or me=p_seller or not public.buyer_visible_seller(p_seller) then return; end if;
  insert into public.buyer_feed_preferences(buyer_id) values(me) on conflict do nothing;
  -- Serialize with disabling view history, so an in-flight visit cannot restore cleared history.
  select track_store_views into tracking from public.buyer_feed_preferences where buyer_id=me for update;
  if tracking is distinct from true then return; end if;
  insert into public.buyer_seller_affinity as a(buyer_id,seller_id,view_count,last_viewed_at)
    values(me,p_seller,1,statement_timestamp())
    on conflict (buyer_id,seller_id) do update set view_count=a.view_count+1,last_viewed_at=excluded.last_viewed_at
    where a.last_viewed_at is null or a.last_viewed_at <= statement_timestamp()-interval '30 minutes';
end
$$;

create function public.my_buyer_sellers(p_favorites boolean,p_offset integer default 0)
returns table(seller_id uuid,username text,store_name text,view_count bigint)
language sql stable security definer set search_path='' as $$
  select a.seller_id,p.username,p.store_name,a.view_count
  from public.buyer_seller_affinity a
  join public.marketplace_profiles p on p.id=a.seller_id
  where a.buyer_id=(select auth.uid()) and
    (case when p_favorites then a.favorite_since is not null else a.view_count>0 and public.buyer_visible_seller(a.seller_id) end)
  order by case when p_favorites then a.favorite_since end desc,
    case when not p_favorites then a.view_count end desc,
    case when not p_favorites then a.last_viewed_at end desc,a.seller_id
  limit case when p_favorites then 25 else 3 end
  offset case when p_favorites then greatest(0,coalesce(p_offset,0)) else 0 end
$$;

create function public.my_buyer_total_spent(p_live boolean) returns bigint
language sql stable security definer set search_path='' as $$
  select case when p_live then (
    select coalesce(sum(o.buyer_spend_cents),0)::bigint
    from public.admin_directory_paid_orders o where o.buyer_id=(select auth.uid())
  ) else (
    select coalesce(sum(o.amount_cents-coalesce(d.refunded_cents,0)),0)::bigint
    from public.orders o
    left join public.official_order_details d on o.is_official and d.order_id=o.id
      and d.refunded_cents between 0 and o.amount_cents
    where o.buyer_id=(select auth.uid()) and o.buyer_id<>o.seller_id and o.payment_livemode is false
      and o.status in ('paid','awaiting_shipment','shipped','delivered')
      and (o.stripe_session_id ~ '^cs_test_[A-Za-z0-9]+$'
        or (o.stripe_session_id is null and o.stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]+$'))
      and not exists(select 1 from public.refund_cases r where r.order_id=o.id and lower(r.status)='refunded')
  ) end
$$;

revoke execute on function public.buyer_visible_seller(uuid) from public,anon,authenticated;
revoke execute on function public.save_buyer_feed_preference(text,numeric,boolean),public.set_buyer_seller_favorite(uuid,boolean),
  public.record_buyer_seller_visit(uuid),public.my_buyer_sellers(boolean,integer),public.my_buyer_total_spent(boolean) from public,anon;
grant execute on function public.save_buyer_feed_preference(text,numeric,boolean),public.set_buyer_seller_favorite(uuid,boolean),
  public.record_buyer_seller_visit(uuid),public.my_buyer_sellers(boolean,integer),public.my_buyer_total_spent(boolean) to authenticated;

commit;
