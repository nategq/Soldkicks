-- SoldKicks storefront-only production candidate. DO NOT run blanket Sandbox migrations.
-- Atomic; no Sandbox rows, no connected accounts, no Stripe changes, no order reservations.
-- Verify exact project identity in the external connector before applying.
begin;
set local lock_timeout='5s';
set local statement_timeout='45s';

do $preflight$ begin
  if to_regclass('public.official_inventory') is null or to_regclass('public.admin_directory_paid_orders') is null
    or to_regclass('public.sneaker_catalog') is null or to_regclass('public.sneaker_catalog_barcode') is null
    or to_regprocedure('public.reserve_official_live_checkout(uuid,uuid)') is null
    or to_regprocedure('public.marketplace_listing_allows_new_trade(uuid,uuid)') is null then
    raise exception 'Incompatible existing SoldKicks public schema';
  end if;
  if exists(select 1 from public.orders where payment_livemode is false or stripe_session_id like 'cs_test_%') then
    raise exception 'Unexpected test orders in target';
  end if;
  if to_regclass('public.footwear_library_metadata') is not null or to_regclass('public.buyer_feed_preferences') is not null
    or to_regclass('public.smartscan_verified_angles') is not null or to_regclass('public.smartscan_catalog_aliases') is not null
    or exists(select 1 from information_schema.columns where table_schema='public' and table_name='sneaker_listings'
         and column_name in ('footwear_category','listing_group_id','variant_quantity')) then
    raise exception 'Target already has part of this release; reconcile before running';
  end if;
end $preflight$;
alter table public.sneaker_listings add column footwear_category text,
  add constraint sneaker_footwear_category_values check(footwear_category is null or
    (product_category='sneakers' and footwear_category in ('men','women','unisex','kids')));
grant select(footwear_category) on public.sneaker_listings to anon,authenticated;
grant insert(footwear_category),update(footwear_category) on public.sneaker_listings to authenticated;
alter table if exists public.sneaker_catalog add column footwear_category text
  check(footwear_category in ('men','women','unisex','kids'));
alter table public.orders add column sneaker_footwear_category text
  check(sneaker_footwear_category in ('men','women','unisex','kids'));
grant select(sneaker_footwear_category) on public.orders to authenticated;

create function public.infer_footwear_category(p_title text,p_native text) returns text
language sql immutable set search_path='' as $$
  select case
    when coalesce(p_title,'') ~* '\m(grade[[:space:]-]+school|gs|youth|big[[:space:]-]+kids|kids)\M' then 'kids'
    when coalesce(p_title,'') ~* '\munisex\M' then 'unisex'
    when coalesce(p_title,'') ~* '\m(wmns|womens|women)\M|\([[:space:]]*w[[:space:]]*\)' then 'women'
    when coalesce(p_title,'') ~* '\m(mens|men)\M|\([[:space:]]*m[[:space:]]*\)' then 'men'
    when p_native='womens' then 'women'
    when p_native='mens' then 'men'
    else null end
$$;
revoke all on function public.infer_footwear_category(text,text) from public;
grant execute on function public.infer_footwear_category(text,text) to anon,authenticated,service_role;

update public.sneaker_listings set footwear_category=public.infer_footwear_category(model_name,footwear_sizing)
where product_category='sneakers' and footwear_category is null
  and public.infer_footwear_category(model_name,footwear_sizing) is not null;
grant select (footwear_category), insert (footwear_category), update (footwear_category) on public.sneaker_catalog to service_role;
create function public.set_listing_footwear_category() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.product_category='sneakers' and new.footwear_category is null then
    new.footwear_category:=public.infer_footwear_category(new.model_name,new.footwear_sizing);
  elsif new.product_category<>'sneakers' then
    new.footwear_category:=null;
  end if;
  return new;
end $$;
revoke all on function public.set_listing_footwear_category() from public,anon,authenticated;
create trigger set_listing_footwear_category before insert or update of model_name,footwear_sizing,footwear_category,product_category
on public.sneaker_listings for each row execute function public.set_listing_footwear_category();

create function public.snapshot_order_footwear_category() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    select footwear_category into new.sneaker_footwear_category from public.sneaker_listings where id=new.listing_id;
  elsif new.sneaker_footwear_category is distinct from old.sneaker_footwear_category then
    raise exception 'An order category snapshot cannot change';
  end if;
  return new;
end $$;
revoke all on function public.snapshot_order_footwear_category() from public,anon,authenticated;
create trigger order_footwear_category_snapshot before insert or update of sneaker_footwear_category
on public.orders for each row execute function public.snapshot_order_footwear_category();


alter table public.sneaker_listings add column listing_group_id uuid, add column variant_quantity integer;
alter table public.sneaker_listings add constraint sneaker_listing_variant_shape check (
  (listing_group_id is null and variant_quantity is null) or
  (listing_group_id is not null and listing_type='buy_now' and product_category='sneakers'
    and ((footwear_category is not distinct from 'kids' and footwear_sizing is null) or
         (footwear_sizing is not null and footwear_sizing in ('mens','womens')))
    and not is_dropship and stream_id is null and ends_at is null
    and ((is_official and variant_quantity is null) or
      (not is_official and variant_quantity is not null and variant_quantity between 0 and 10000))));
create unique index sneaker_variant_group_size on public.sneaker_listings(listing_group_id,footwear_sizing,size_system,us_size)
  nulls not distinct where listing_group_id is not null;

create function public.footwear_category_matches(p_category text,p_filter text) returns boolean
language sql immutable set search_path='' as $$
  select case coalesce(nullif(p_filter,''),'all')
    when 'all' then true when 'men' then coalesce(p_category in ('men','unisex'),false)
    when 'women' then coalesce(p_category in ('women','unisex'),false)
    when 'kids' then p_category is not distinct from 'kids' else false end
$$;
revoke all on function public.footwear_category_matches(text,text) from public;
grant execute on function public.footwear_category_matches(text,text) to anon,authenticated,service_role;


grant select (listing_group_id,variant_quantity) on public.sneaker_listings to anon,authenticated;

create function public.guard_sneaker_variant_identity() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' and old.listing_group_id is not null and
     row(new.listing_group_id,new.seller_id,new.brand,new.model_name,new.style_code_sku,new.footwear_sizing,new.size_system,new.us_size,new.is_official)
     is distinct from
     row(old.listing_group_id,old.seller_id,old.brand,old.model_name,old.style_code_sku,old.footwear_sizing,old.size_system,old.us_size,old.is_official)
  then raise exception 'A saved size cannot change its product or size identity'; end if;
  if current_user in ('anon','authenticated') and new.listing_group_id is not null then
    if tg_op='INSERT' or (tg_op='UPDATE' and
      row(new.listing_group_id,new.variant_quantity) is distinct from row(old.listing_group_id,old.variant_quantity))
    then raise exception using errcode='42501',message='Use SoldKicks variant inventory tools to change stock'; end if;
  end if;
  return new;
end $$;
create trigger guard_sneaker_variant_identity before insert or update on public.sneaker_listings
  for each row execute function public.guard_sneaker_variant_identity();

revoke all on function public.guard_sneaker_variant_identity() from public,anon,authenticated;

create or replace function public.production_seller_storefront_grouped_listing_ids(
  p_seller uuid, p_excluded uuid, p_limit integer, p_offset integer, p_footwear_category text default null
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
      and public.footwear_category_matches(l.footwear_category,p_footwear_category)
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

revoke all on function public.production_seller_storefront_grouped_listing_ids(uuid,uuid,integer,integer,text) from public;
grant execute on function public.production_seller_storefront_grouped_listing_ids(uuid,uuid,integer,integer,text) to anon,authenticated,service_role;

create or replace function public.production_official_storefront_grouped_listing_ids(
  p_excluded uuid, p_limit integer, p_offset integer, p_footwear_category text default null
) returns table(listing_id uuid)
language sql stable security invoker
set search_path = ''
as $$
  with excluded as (
    select l.listing_group_id from public.sneaker_listings l
    where l.id=p_excluded and l.is_official
  ), ranked as (
    select l.id,
      max(l.created_at) over(partition by l.listing_group_id,(case when l.listing_group_id is null then l.id end)) as group_at,
      row_number() over(
        partition by l.listing_group_id,(case when l.listing_group_id is null then l.id end)
        order by l.price_cents asc,l.id desc
      ) as group_rank
    from public.sneaker_listings l
    where l.is_official and l.status='active' and l.listing_type='buy_now'
      and l.moderated_at is null
      and public.footwear_category_matches(l.footwear_category,p_footwear_category)
      and l.id is distinct from p_excluded
      and (l.listing_group_id is null or l.listing_group_id is distinct from (select e.listing_group_id from excluded e))
  )
  select r.id from ranked r where r.group_rank=1 order by r.group_at desc,r.id desc
  limit least(greatest(coalesce(p_limit,24),1),200)
  offset least(greatest(coalesce(p_offset,0),0),24000000);
$$;

revoke all on function public.production_official_storefront_grouped_listing_ids(uuid,integer,integer,text) from public;
grant execute on function public.production_official_storefront_grouped_listing_ids(uuid,integer,integer,text) to anon,authenticated,service_role;

create or replace function public.get_listing_variant_options(p_listing uuid)
returns table(listing_id uuid,listing_group_id uuid,us_size numeric,size_system text,footwear_sizing text,price_cents integer,available_units integer,footwear_category text)
language sql stable security invoker set search_path='' as $$
  select l.id,l.listing_group_id,l.us_size,l.size_system,l.footwear_sizing,l.price_cents,
    case when l.is_official then inv.available_units else l.variant_quantity end,l.footwear_category
  from public.sneaker_listings ref
  join public.sneaker_listings l on l.listing_group_id=ref.listing_group_id and l.seller_id=ref.seller_id
    and l.is_official=ref.is_official
    and l.brand=ref.brand and l.model_name=ref.model_name and l.style_code_sku=ref.style_code_sku
  left join public.official_inventory origin_inv on origin_inv.listing_id=ref.id
  left join public.official_inventory inv on inv.listing_id=l.id
  where ref.id=p_listing and ref.listing_type='buy_now'
    and public.marketplace_listing_allows_new_trade(ref.id,null)
    and ((ref.is_official and origin_inv.enabled and origin_inv.supplier_id is null) or
      (not ref.is_official and (ref.status='active' or (ref.status='queued' and ref.variant_quantity=0))))
    and l.status='active' and l.listing_type='buy_now' and public.marketplace_listing_allows_new_trade(l.id,null)
    and ((l.is_official and inv.enabled and inv.supplier_id is null and inv.available_units>0)
      or (not l.is_official and l.variant_quantity>0))
  order by l.footwear_sizing,l.size_system,l.us_size,l.id
$$;

revoke all on function public.get_listing_variant_options(uuid) from public,anon,authenticated; grant execute on function public.get_listing_variant_options(uuid) to service_role;


create function public.production_marketplace_category_items(
  p_footwear_category text, p_type text, p_search text, p_limit integer, p_offset integer
)
returns jsonb language sql stable security invoker set search_path='' as $$
  with cards as (
    select distinct on(coalesce(l.listing_group_id,l.id)) l.id,l.seller_id,l.created_at
    from public.sneaker_listings l
    where l.status='active' and (l.is_official or l.variant_quantity is null or l.variant_quantity>0)
      and not public.storefront_start_is_suppressed(l.id)
      and l.listing_type in ('buy_now','timed_auction')
      and (l.ends_at is null or l.ends_at > now())
      and (l.storefront_starts_at is null or l.storefront_starts_at <= now())
      and (p_type='all' or l.listing_type=p_type)
      and l.product_category='sneakers'
      and l.moderated_at is null and l.live_moderated_at is null
      and public.footwear_category_matches(l.footwear_category, p_footwear_category)
      and not exists (
        select 1 from regexp_split_to_table(left(coalesce(p_search,''),100),'\s+') as term(value)
        where strpos(lower(concat_ws(' ',l.brand,l.model_name,l.style_code_sku,l.condition)),lower(term.value))=0
          and term.value <> ''
      )
    order by coalesce(l.listing_group_id,l.id),l.price_cents,l.id
  ), eligible as materialized (
    select l.id,l.seller_id,row_number() over(partition by l.seller_id order by l.created_at desc,l.id desc) as seller_round
    from cards l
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
    'id',l.id,'seller_id',l.seller_id,'is_official',l.is_official,'listing_group_id',l.listing_group_id,
    'brand',l.brand,'model_name',l.model_name,'photo_urls',l.photo_urls,
    'price_cents',l.price_cents,'high_bid_cents',l.high_bid_cents,'listing_type',l.listing_type,
    'us_size',l.us_size,'size_system',l.size_system,'footwear_sizing',l.footwear_sizing,'footwear_category',l.footwear_category,'product_category',l.product_category,'apparel_size',l.apparel_size,
    'seller',case when p.id is null then null else jsonb_build_object('username',p.username) end
  ) order by page.seller_round,page.display_slot),'[]'::jsonb)
  from page join public.sneaker_listings l on l.id=page.id
  left join public.marketplace_profiles p on p.id=l.seller_id
$$;

revoke execute on function public.production_marketplace_category_items(text,text,text,integer,integer) from public;
grant execute on function public.production_marketplace_category_items(text,text,text,integer,integer) to anon,authenticated,service_role;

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


create table public.smartscan_verified_angles(
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid not null references public.sneaker_catalog(id),
  viewpoint text not null check(viewpoint in ('lateral','medial','front','heel','top','other')),
  reference_photo_path text not null unique
    check(reference_photo_path ~ '^catalog/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$'),
  image_embedding extensions.vector(512) not null,
  embedding_model text not null default 'openai/clip-vit-base-patch32'
    check(embedding_model='openai/clip-vit-base-patch32'),
  provenance text not null check(length(trim(provenance)) between 10 and 600),
  approved boolean not null default false,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check(not approved or approved_at is not null)
);
alter table public.smartscan_verified_angles enable row level security;
revoke all on public.smartscan_verified_angles from public,anon,authenticated;
grant select,insert,update on public.smartscan_verified_angles to service_role;
create index smartscan_verified_angles_catalog_idx on public.smartscan_verified_angles(catalog_id);
create index smartscan_verified_angles_cosine_idx on public.smartscan_verified_angles
  using hnsw (image_embedding extensions.vector_cosine_ops) where approved;

create function public.smartscan_visual_reference_matches(query_embedding extensions.vector,min_similarity double precision)
returns table(catalog_id uuid, similarity double precision, reference_photo_path text)
language sql stable security invoker set search_path='' as $$
  with angles as materialized (
    select a.catalog_id,1-(a.image_embedding operator(extensions.<=>) query_embedding) as score,a.reference_photo_path
    from public.smartscan_verified_angles a
    join public.sneaker_catalog c on c.id=a.catalog_id and c.review_status='approved'
    where a.approved and min_similarity between 0.55 and 1 and extensions.vector_dims(query_embedding)=512
    order by a.image_embedding operator(extensions.<=>) query_embedding limit 40
  ), legacy as materialized (
    select c.id as catalog_id,1-(c.image_embedding operator(extensions.<=>) query_embedding) as score,c.reference_photo_path
    from public.sneaker_catalog c
    where c.review_status='approved' and c.image_embedding is not null
      and c.embedding_model='openai/clip-vit-base-patch32'
      and min_similarity between 0.55 and 1 and extensions.vector_dims(query_embedding)=512
    order by c.image_embedding operator(extensions.<=>) query_embedding limit 15
  ), all_matches as (
    select * from angles union all select * from legacy
  ), best_for_identity as (
    select distinct on (m.catalog_id) m.catalog_id,m.score,m.reference_photo_path from all_matches m
    where m.score>=min_similarity and m.score<=1.000001
    order by m.catalog_id,m.score desc,m.reference_photo_path asc nulls last
  )
  select b.catalog_id,b.score,b.reference_photo_path from best_for_identity b order by b.score desc,b.catalog_id limit 12;
$$;
revoke all on function public.smartscan_visual_reference_matches(extensions.vector,double precision) from public,anon,authenticated;
grant execute on function public.smartscan_visual_reference_matches(extensions.vector,double precision) to service_role;

create table if not exists public.smartscan_catalog_merge_drafts (
  id uuid primary key default gen_random_uuid(),
  duplicate_catalog_id uuid not null,
  canonical_catalog_id uuid not null,
  rationale text not null check(char_length(rationale) between 12 and 400),
  identity_snapshot jsonb not null,
  created_at timestamptz not null default now(),
  check(duplicate_catalog_id<>canonical_catalog_id),
  unique(duplicate_catalog_id,canonical_catalog_id)
);
alter table public.smartscan_catalog_merge_drafts enable row level security;
revoke all on table public.smartscan_catalog_merge_drafts from public,anon,authenticated;
grant select on table public.smartscan_catalog_merge_drafts to service_role;

create function public.smartscan_stage_catalog_merge(p_duplicate uuid,p_canonical uuid,p_rationale text)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
  duplicate_row record;
  canonical_row record;
  draft_id uuid;
  note text:=btrim(p_rationale);
begin
  if p_duplicate is null or p_canonical is null or p_duplicate=p_canonical
    or note is null or char_length(note) not between 12 and 400 then return null; end if;
  -- Serialize bounded administrative drafts only; never lock or update the source catalog.
  perform pg_catalog.pg_advisory_xact_lock(22115021);
  select id,brand,model,colorway,style_code,review_status,reference_photo_path,embedding_model,(image_embedding is not null) as indexed
  into duplicate_row from public.sneaker_catalog where id=p_duplicate;
  select id,brand,model,colorway,style_code,review_status,reference_photo_path,embedding_model,(image_embedding is not null) as indexed
  into canonical_row from public.sneaker_catalog where id=p_canonical;
  if duplicate_row.id is null or canonical_row.id is null or canonical_row.review_status<>'approved'
    or lower(btrim(duplicate_row.brand))<>lower(btrim(canonical_row.brand))
    or regexp_replace(upper(duplicate_row.style_code),'[^A-Z0-9]','','g')=''
    or regexp_replace(upper(duplicate_row.style_code),'[^A-Z0-9]','','g')<>
       regexp_replace(upper(canonical_row.style_code),'[^A-Z0-9]','','g') then return null; end if;
  select id into draft_id from public.smartscan_catalog_merge_drafts
    where duplicate_catalog_id=p_duplicate and canonical_catalog_id=p_canonical;
  if found then return draft_id; end if;
  if exists(select 1 from public.smartscan_catalog_merge_drafts
     where duplicate_catalog_id in (p_duplicate,p_canonical) or canonical_catalog_id=p_duplicate) then return null; end if;
  insert into public.smartscan_catalog_merge_drafts(duplicate_catalog_id,canonical_catalog_id,rationale,identity_snapshot)
   values(p_duplicate,p_canonical,note,jsonb_build_object('duplicate',to_jsonb(duplicate_row),'canonical',to_jsonb(canonical_row)))
   returning id into draft_id;
  return draft_id;
end
$function$;
revoke all on function public.smartscan_stage_catalog_merge(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.smartscan_stage_catalog_merge(uuid,uuid,text) to service_role;

-- One reversible lookup alias per verified duplicate. Original rows, media and
-- evidence remain intact. Use only after separately reviewing a merge proposal.
create table public.smartscan_catalog_aliases(
  duplicate_catalog_id uuid primary key references public.sneaker_catalog(id),
  canonical_catalog_id uuid not null references public.sneaker_catalog(id),
  proposal_id uuid not null unique references public.smartscan_catalog_merge_drafts(id),
  enabled boolean not null default true,
  approved_at timestamptz not null default now(),
  check(duplicate_catalog_id<>canonical_catalog_id)
);
alter table public.smartscan_catalog_aliases enable row level security;
revoke all on public.smartscan_catalog_aliases from public,anon,authenticated,service_role;
grant select on public.smartscan_catalog_aliases to service_role;
create function public.smartscan_apply_catalog_alias(p_proposal uuid,p_enabled boolean)
returns boolean language plpgsql security definer set search_path=''
as $alias$
declare item public.smartscan_catalog_merge_drafts;
begin
  perform pg_catalog.pg_advisory_xact_lock(22115021);
  select * into item from public.smartscan_catalog_merge_drafts where id=p_proposal;
  if not found or p_enabled is null then return false; end if;
  if not p_enabled then
    update public.smartscan_catalog_aliases set enabled=false where proposal_id=item.id;
    return found;
  end if;
  -- Recheck the real records as they exist now, not the saved draft snapshot.
  if public.smartscan_stage_catalog_merge(item.duplicate_catalog_id,item.canonical_catalog_id,item.rationale) is distinct from item.id then
    return false;
  end if;
  if exists(select 1 from public.smartscan_catalog_aliases where enabled and
    (duplicate_catalog_id=item.canonical_catalog_id or canonical_catalog_id=item.duplicate_catalog_id)) then return false; end if;
  insert into public.smartscan_catalog_aliases(duplicate_catalog_id,canonical_catalog_id,proposal_id)
   values(item.duplicate_catalog_id,item.canonical_catalog_id,item.id)
   on conflict(duplicate_catalog_id) do update set enabled=true,approved_at=now()
   where public.smartscan_catalog_aliases.proposal_id=item.id;
  return found;
end
$alias$;
revoke all on function public.smartscan_apply_catalog_alias(uuid,boolean) from public,anon,authenticated;
grant execute on function public.smartscan_apply_catalog_alias(uuid,boolean) to service_role;

-- Additive, isolated SoldKicks Sandbox only. No catalog, media or scan history writes.
set local lock_timeout = '5s';

create table if not exists public.footwear_library_suggestions (
 id uuid primary key default gen_random_uuid(),
 requester_key text not null check (requester_key ~ '^[a-zA-Z0-9_-]{43}$'),
 identity_key text not null check (identity_key ~ '^[a-zA-Z0-9_-]{43}$'),
 brand text not null check (length(btrim(brand)) between 1 and 64),
 model text not null check (length(btrim(model)) between 1 and 100),
 style_code text check (style_code is null or style_code ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$'),
 created_at timestamptz not null default clock_timestamp(),
 reviewed_at timestamptz,
 decision text check (decision in ('verified-elsewhere','declined')),
 unique (requester_key,identity_key)
);
alter table public.footwear_library_suggestions enable row level security;
revoke all on public.footwear_library_suggestions from public, anon, authenticated, service_role;
grant select,update(reviewed_at,decision) on public.footwear_library_suggestions to service_role;
create index if not exists footwear_suggestions_requester_time_idx on public.footwear_library_suggestions(requester_key, created_at desc);
create index if not exists footwear_suggestions_pending_idx on public.footwear_library_suggestions(created_at) where reviewed_at is null;

create function public.footwear_library_suggest(p_client text,p_identity text,p_brand text,p_model text,p_style text)
returns text language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz:=date_trunc('day',now(),'UTC');
begin
 if p_client is null or p_client !~ '^[a-zA-Z0-9_-]{43}$'
   or p_identity is null or p_identity !~ '^[a-zA-Z0-9_-]{43}$'
   or p_brand is null or length(btrim(p_brand)) not between 1 and 64
   or p_model is null or length(btrim(p_model)) not between 1 and 100
   or (p_style is not null and p_style !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$') then return null; end if;
 perform pg_advisory_xact_lock(112314117);
 if exists(select 1 from public.footwear_library_suggestions where requester_key=p_client and identity_key=p_identity) then return 'queued'; end if;
 if pg_total_relation_size('public.footwear_library_suggestions'::regclass)>=16*1024*1024
   or (select count(*) from public.footwear_library_suggestions where requester_key=p_client and created_at>=cutoff)>=3
   or (select count(*) from public.footwear_library_suggestions where created_at>=cutoff)>=50
 then return 'full'; end if;
 insert into public.footwear_library_suggestions(requester_key,identity_key,brand,model,style_code)
 values(p_client,p_identity,btrim(p_brand),btrim(p_model),p_style)
 on conflict (requester_key,identity_key) do nothing;
 return 'queued';
end;
$$;
revoke all on function public.footwear_library_suggest(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.footwear_library_suggest(text,text,text,text,text) to service_role;

-- Additive read model. Does not insert/update/delete any catalog or inventory row.
create extension if not exists pg_trgm with schema extensions;

create table public.footwear_library_metadata (
  catalog_id uuid primary key references public.sneaker_catalog(id),
  category text not null default 'unknown' check (category in ('sneakers','boots','dress_shoes','casual','designer','other','unknown')),
  aliases text not null default '' check (length(aliases)<=400)
);
alter table public.footwear_library_metadata enable row level security;
revoke all on table public.footwear_library_metadata from public,anon,authenticated;
grant select,insert,update on table public.footwear_library_metadata to service_role;

create index footwear_catalog_public_search_idx on public.sneaker_catalog
using gin ((lower(brand||' '||model||' '||coalesce(colorway,'')||' '||style_code)) extensions.gin_trgm_ops)
where review_status='approved';
create index footwear_catalog_public_brand_code_idx
on public.sneaker_catalog (lower(btrim(brand)),upper(btrim(style_code)))
where review_status='approved';
create index footwear_listing_active_code_idx
on public.sneaker_listings (lower(btrim(brand)),upper(btrim(style_code_sku)))
where listing_type='buy_now' and status='active' and moderated_at is null and live_moderated_at is null;
create index footwear_pending_order_lookup_idx on public.orders(listing_id) where status='pending';

-- A reviewed alias, not fuzzy matching, can combine historically duplicated identities.
create view public.footwear_library_identities with (security_invoker=true) as
select c.id,c.brand,c.model,c.colorway,c.style_code,c.retail_price_cents,c.description,
  case when c.reference_photo_path ~* '^catalog/[a-z0-9][a-z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$' then c.reference_photo_path end reference_photo_path,
  coalesce(m.category, case when c.model ~* '\mboots?\M' then 'boots' else 'unknown' end) category,
  lower(c.brand||' '||c.model||' '||coalesce(c.colorway,'')||' '||c.style_code) search_name
from public.sneaker_catalog c
left join public.footwear_library_metadata m on m.catalog_id=c.id
where c.review_status='approved' and not exists (
  select 1 from public.smartscan_catalog_aliases a
  join public.sneaker_catalog target on target.id=a.canonical_catalog_id and target.review_status='approved'
  where a.duplicate_catalog_id=c.id and a.enabled
);
revoke all on public.footwear_library_identities from public,anon,authenticated;
grant select on public.footwear_library_identities to service_role;

-- This is a projection, never a stock cache: checkout remains the sole inventory writer.
-- Variant rows represent separately purchasable sizes; legacy independent rows are one pair.
-- No active auction/live copy can add units. Conflicting exact identities fail closed.
create function public.footwear_library_eligible_offers(p_checkout_mode text, p_id uuid default null)
returns table (
  catalog_id uuid,listing_id uuid,seller_id uuid,seller_name text,is_official boolean,
  size numeric,size_system text,condition text,asking_price_cents integer,available_quantity integer
)
language sql stable security invoker set search_path='' as $$
  select linked.catalog_id,l.id,
    case when l.is_official then null::uuid else l.seller_id end,
    case when l.is_official then 'SoldKicks Official Drops' else coalesce(nullif(btrim(s.store_name),''),nullif(btrim(s.username),''),'SoldKicks seller') end,
    l.is_official,l.us_size,l.size_system,l.condition,l.price_cents,
    case when l.is_official then i.available_units else 1 end
  from public.sneaker_listings l
  left join public.official_inventory i on i.listing_id=l.id and l.is_official
  left join public.marketplace_profiles s on s.id=l.seller_id and not l.is_official
  cross join lateral (
    select min(candidate.catalog_id::text)::uuid as catalog_id
    from (
      select distinct coalesce(target.id,c.id) as catalog_id
      from public.sneaker_catalog c
      left join public.smartscan_catalog_aliases a on a.duplicate_catalog_id=c.id and a.enabled
      left join public.sneaker_catalog target on target.id=a.canonical_catalog_id and target.review_status='approved'
      where c.review_status='approved' and lower(btrim(c.brand))=lower(btrim(l.brand))
        and upper(btrim(c.style_code))=upper(btrim(l.style_code_sku))
    ) candidate
    having count(*)=1
  ) linked
  where p_checkout_mode='official' and l.listing_type='buy_now'
    and l.status='active' and l.moderated_at is null and l.live_moderated_at is null
    and l.product_category='sneakers' and l.stream_id is null
    and l.storefront_duration_seconds is null
    and (l.storefront_starts_at is null or l.storefront_starts_at<=statement_timestamp())
    and l.style_code_sku is not null and l.price_cents>0
    and (p_id is null or linked.catalog_id=p_id)
    and exists(select 1 from public.footwear_library_identities canonical where canonical.id=linked.catalog_id)
    and public.marketplace_listing_allows_new_trade(l.id,null)
    and (
      ( l.is_official and i.enabled and i.available_units>0
        and (i.supplier_id is null or exists(
          select 1 from public.official_suppliers supplier where supplier.id=i.supplier_id and supplier.active and supplier.approved))
        -- QA fixtures can only contribute in Sandbox mode; never project them in live mode.
        and l.model_name not like 'Sandbox QA %' and l.listing_group_id is null
      )
    );
$$;

create function public.footwear_library_search(
  p_query text default null,p_brand text default null,p_category text default null,p_in_stock boolean default false,
  p_size text default null,p_size_system text default null,p_condition text default null,
  p_min_retail integer default null,p_max_retail integer default null,p_offset integer default 0,p_limit integer default 24,
  p_checkout_mode text default 'none'
) returns table (
  id uuid,brand text,model text,colorway text,style_code text,category text,description text,retail_price_cents integer,
  reference_photo_path text,available_quantity bigint
)
language sql stable security invoker set search_path='' as $$
  with phrase as (
    select nullif(lower(btrim(left(p_query,80))),'') term
  ), offers as (
    select o.catalog_id,sum(o.available_quantity)::bigint quantity,
      bool_or((p_size is null or o.size::text=btrim(p_size) or o.size=case
           when p_size ~ '^[0-9]{1,3}(\.[0-9]{1,3})?$' then p_size::numeric end)
        and (p_size_system is null or upper(o.size_system)=upper(left(p_size_system,10)))
        and (p_condition is null or lower(o.condition)=lower(left(p_condition,40)))) matching
    from public.footwear_library_eligible_offers(p_checkout_mode) o group by o.catalog_id
  )
  select c.id,c.brand,c.model,c.colorway,c.style_code,c.category,left(c.description,1000),c.retail_price_cents,
    c.reference_photo_path, coalesce(o.quantity,0)
  from public.footwear_library_identities c cross join phrase q
  left join offers o on o.catalog_id=c.id
  where (p_brand is null or lower(c.brand)=lower(left(p_brand,80)))
    and (p_category is null or c.category=left(p_category,30))
    and (p_min_retail is null or c.retail_price_cents>=greatest(p_min_retail,0))
    and (p_max_retail is null or c.retail_price_cents<=p_max_retail)
    and (not coalesce(p_in_stock,false) or o.quantity>0)
    and ((p_size is null and p_size_system is null and p_condition is null) or o.matching)
    and (q.term is null or (length(q.term)>=2 and (
      c.search_name like '%'||replace(replace(replace(q.term,'\','\\'),'%','\%'),'_','\_')||'%'
      or (length(q.term)>=4 and q.term operator(extensions.<%) c.search_name)
      or exists(select 1 from public.footwear_library_metadata m where m.catalog_id=c.id and
        strpos(lower(m.aliases),q.term)>0)
      or exists(select 1 from public.sneaker_catalog_barcode b
        left join public.smartscan_catalog_aliases a on a.duplicate_catalog_id=b.catalog_id and a.enabled
        where coalesce(a.canonical_catalog_id,b.catalog_id)=c.id and b.barcode=q.term)
      or exists(select 1 from public.smartscan_catalog_aliases a join public.sneaker_catalog old on old.id=a.duplicate_catalog_id
        where a.enabled and a.canonical_catalog_id=c.id and old.review_status='approved' and lower(old.style_code)=q.term)
    )))
  order by (q.term is not null and lower(c.style_code)=q.term) desc,
           (q.term is not null and lower(c.model)=q.term) desc,
           lower(c.brand),lower(c.model),c.id
  offset greatest(coalesce(p_offset,0),0) limit least(greatest(coalesce(p_limit,24),1),61);
$$;

create function public.footwear_library_brands(p_checkout_mode text default 'none')
returns table (brand text,available_quantity bigint)
language sql stable security invoker set search_path='' as $$
  with stock as (
    select catalog_id,sum(o.available_quantity)::bigint quantity from public.footwear_library_eligible_offers(p_checkout_mode) o group by catalog_id
  )
  select min(c.brand),coalesce(sum(s.quantity),0)::bigint
  from public.footwear_library_identities c left join stock s on c.id=s.catalog_id
  group by lower(c.brand) order by lower(c.brand);
$$;

create function public.footwear_library_product(p_id uuid,p_checkout_mode text default 'none')
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'id',c.id,'brand',c.brand,'model',c.model,'colorway',c.colorway,'style_code',c.style_code,'category',c.category,
    'description',left(c.description,1000),'retail_price_cents',c.retail_price_cents,'reference_photo_path',c.reference_photo_path,
    'available_quantity',coalesce(stock.total,0),'offers',coalesce(stock.offers,'[]'::jsonb),
    'reference_photo_paths',coalesce(media.paths,'[]'::jsonb),
    'barcodes',coalesce((select jsonb_agg(b.barcode order by b.barcode) from public.sneaker_catalog_barcode b
      where b.catalog_id=c.id and b.barcode ~ '^[0-9]{8,14}$'),'[]'::jsonb))
  from public.footwear_library_identities c
  left join lateral (
    with relevant as materialized (select o.* from public.footwear_library_eligible_offers(p_checkout_mode,p_id) o)
    select (select sum(o.available_quantity)::bigint from relevant o) total,
      (select jsonb_agg(to_jsonb(offer)-'catalog_id' order by offer.asking_price_cents,offer.listing_id)
       from (select * from relevant order by asking_price_cents,listing_id limit 250) offer) offers
  ) stock on true
  left join lateral (
    select jsonb_agg(thumb.path order by thumb.path is distinct from c.reference_photo_path,thumb.path) paths from (
      select c.reference_photo_path path where c.reference_photo_path is not null
      union
      select a.reference_photo_path from public.smartscan_verified_angles a where a.catalog_id=c.id and a.approved
        and a.reference_photo_path ~* '^catalog/[a-z0-9][a-z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$'
    ) thumb
  ) media on true
  where c.id=p_id;
$$;

create function public.footwear_library_sitemap(p_after uuid default null,p_limit integer default 2000,p_prefix text default null)
returns table(id uuid) language sql stable security invoker set search_path='' as $$
  select c.id from public.footwear_library_identities c
  where (p_after is null or c.id>p_after)
    and (p_prefix is null or case when p_prefix ~ '^[0-9A-Fa-f]{1,2}$' then
      c.id >= (rpad(p_prefix,8,'0')||'-0000-0000-0000-000000000000')::uuid
      and c.id <= (rpad(p_prefix,8,'f')||'-ffff-ffff-ffff-ffffffffffff')::uuid
      else false end)
  order by c.id
  limit least(greatest(coalesce(p_limit,2000),1),5000);
$$;


-- Admin health only. Candidate rows include all active Buy Now listings,
-- while purchasable rows reflect the trusted caller's checkout mode.
create function public.footwear_library_inventory_audit(p_checkout_mode text default 'none')
returns table(candidate_rows bigint,matched_purchasable_rows bigint,missing_sku_rows bigint,
              unmatched_sku_rows bigint,ambiguous_sku_rows bigint)
language sql stable security invoker set search_path='' as $$
  with candidates as (
    select l.style_code_sku, x.match_count
    from public.sneaker_listings l
    cross join lateral (
      select count(distinct coalesce(target.id,c.id)) match_count
      from public.sneaker_catalog c
      left join public.smartscan_catalog_aliases a on a.duplicate_catalog_id=c.id and a.enabled
      left join public.sneaker_catalog target on target.id=a.canonical_catalog_id and target.review_status='approved'
      where c.review_status='approved' and lower(btrim(c.brand))=lower(btrim(l.brand))
        and upper(btrim(c.style_code))=upper(btrim(l.style_code_sku))
    ) x
    where l.listing_type='buy_now' and l.status='active' and l.moderated_at is null and l.live_moderated_at is null
      and l.product_category='sneakers' and l.stream_id is null and l.storefront_duration_seconds is null
  )
  select count(*),(select count(*) from public.footwear_library_eligible_offers(p_checkout_mode)),
    count(*) filter(where nullif(btrim(style_code_sku),'') is null),
    count(*) filter(where nullif(btrim(style_code_sku),'') is not null and match_count=0),
    count(*) filter(where match_count>1)
  from candidates;
$$;

revoke all on function public.footwear_library_eligible_offers(text,uuid),
  public.footwear_library_search(text,text,text,boolean,text,text,text,integer,integer,integer,integer,text),
  public.footwear_library_brands(text),public.footwear_library_product(uuid,text),public.footwear_library_sitemap(uuid,integer,text),
  public.footwear_library_inventory_audit(text)
  from public,anon,authenticated;
grant execute on function public.footwear_library_eligible_offers(text,uuid),
  public.footwear_library_search(text,text,text,boolean,text,text,text,integer,integer,integer,integer,text),
  public.footwear_library_brands(text),public.footwear_library_product(uuid,text),public.footwear_library_sitemap(uuid,integer,text),
  public.footwear_library_inventory_audit(text)
  to service_role;

-- Read-only staff queue derived from active listings. No listings or catalog records are changed.
create function public.footwear_library_listing_review(p_limit integer default 20)
returns table(brand text,model text,style_code text,reason text,listing_count bigint)
language sql stable security invoker set search_path='' as $$
 with active as (
   select l.brand,l.model_name,upper(nullif(btrim(l.style_code_sku),'')) style_code,
     (select count(distinct coalesce(target.id,c.id))
      from public.sneaker_catalog c
      left join public.smartscan_catalog_aliases a on a.duplicate_catalog_id=c.id and a.enabled
      left join public.sneaker_catalog target on target.id=a.canonical_catalog_id and target.review_status='approved'
      where c.review_status='approved' and lower(btrim(c.brand))=lower(btrim(l.brand))
        and upper(btrim(c.style_code))=upper(nullif(btrim(l.style_code_sku),''))) matches
   from public.sneaker_listings l
   where l.status='active' and l.moderated_at is null and l.live_moderated_at is null
     and l.product_category='sneakers'
 ), review as (
   select min(a.brand) brand,min(a.model_name) model,a.style_code,
    case when a.style_code is null then 'missing_code'
         when a.matches>1 then 'ambiguous_code' else 'unverified_code' end reason,count(*) listing_count
   from active a where a.matches<>1
   group by lower(a.brand),lower(a.model_name),a.style_code,a.matches
 )
 select r.brand,r.model,r.style_code,r.reason,r.listing_count from review r
 order by r.listing_count desc,lower(r.brand),lower(r.model),r.style_code
 limit least(greatest(coalesce(p_limit,20),1),100)
$$;
revoke all on function public.footwear_library_listing_review(integer) from public,anon,authenticated;
grant execute on function public.footwear_library_listing_review(integer) to service_role;

-- Existing Official listing status, price, payment paths, retailer details and stock are not changed.
commit;
