begin;
set local lock_timeout='5s';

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
do $catalog$ begin
  if to_regclass('public.sneaker_catalog') is not null then
    update public.sneaker_catalog set footwear_category=public.infer_footwear_category(model,null)
      where footwear_category is null and public.infer_footwear_category(model,null) is not null;
    grant select (footwear_category), insert (footwear_category), update (footwear_category)
      on public.sneaker_catalog to service_role;
  end if;
end $catalog$;
update public.orders set sneaker_footwear_category=public.infer_footwear_category(sneaker_title,sneaker_footwear_sizing)
where sneaker_footwear_category is null
  and public.infer_footwear_category(sneaker_title,sneaker_footwear_sizing) is not null;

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

-- Preserve legacy adult-labelled GS entries for review, but new GS sizes
-- use their own scale and cannot masquerade as an adult size.
alter table public.sneaker_listings drop constraint sneaker_listing_variant_shape;
alter table public.sneaker_listings add constraint sneaker_listing_variant_shape check (
  (listing_group_id is null and variant_quantity is null) or
  (listing_group_id is not null and listing_type='buy_now' and product_category='sneakers'
    and ((footwear_category is not distinct from 'kids' and footwear_sizing is null) or
         (footwear_sizing is not null and footwear_sizing in ('mens','womens')))
    and not is_dropship and stream_id is null and ends_at is null
    and ((is_official and variant_quantity is null) or
      (not is_official and variant_quantity is not null and variant_quantity between 0 and 10000))));
drop index public.sneaker_variant_group_size;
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


create or replace function public.save_official_inventory(p_admin uuid, p_listing uuid, p_item jsonb,
  p_supplier uuid, p_reference text, p_wholesale integer, p_shipping integer, p_fulfillment integer,
  p_units integer, p_enabled boolean)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  item public.sneaker_listings;
  available integer;
begin
  if p_supplier is not null and not exists (select 1 from public.official_suppliers
    where id = p_supplier and (not p_enabled or (approved and active)) for share) then
    raise exception 'Choose an approved, active supplier before publishing';
  end if;
  if p_listing is null then
    insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,us_size,size_system,footwear_sizing,footwear_category,
      condition,box_status,main_color,description,price_cents,photo_urls,status,listing_type,is_official)
    values (p_admin,p_item->>'brand',p_item->>'model_name',coalesce(p_item->>'style_code_sku',''),
      (p_item->>'us_size')::numeric,p_item->>'size_system',p_item->>'footwear_sizing',p_item->>'footwear_category',p_item->>'condition',p_item->>'box_status',
      p_item->>'main_color',p_item->>'description',(p_item->>'price_cents')::integer,
      array(select jsonb_array_elements_text(p_item->'photo_urls')),'queued','buy_now',true)
    returning * into item;
  else
    select * into item from public.sneaker_listings where id = p_listing for update;
    if not found or item.listing_type <> 'buy_now'
       or (not item.is_official and (item.seller_id <> p_admin or item.status <> 'active' or exists (
         select 1 from public.orders where listing_id = p_listing and status <> 'expired'))) then
      raise exception 'Choose an active fixed-price listing owned by this administrator with no active or completed orders';
    end if;
    update public.sneaker_listings set is_official = true, brand = p_item->>'brand',
      model_name = p_item->>'model_name', style_code_sku = coalesce(p_item->>'style_code_sku',''),
      us_size = (p_item->>'us_size')::numeric, size_system = p_item->>'size_system',
      footwear_sizing = case when p_item ? 'footwear_sizing' then p_item->>'footwear_sizing' else item.footwear_sizing end,
      footwear_category = case when p_item ? 'footwear_category' then p_item->>'footwear_category' else item.footwear_category end,
      condition = p_item->>'condition', box_status = p_item->>'box_status', main_color = p_item->>'main_color',
      description = p_item->>'description', price_cents = (p_item->>'price_cents')::integer,
      photo_urls = array(select jsonb_array_elements_text(p_item->'photo_urls'))
    where id = p_listing;
  end if;

  -- For an existing drop, stock changes are deltas against the locked inventory.
  insert into public.official_inventory as inventory
    (listing_id,supplier_id,sourcing_reference,wholesale_cents,shipping_cents,fulfillment_cents,available_units,enabled)
  values (item.id,p_supplier,p_reference,p_wholesale,p_shipping,p_fulfillment,greatest(0,p_units),p_enabled)
  on conflict (listing_id) do update set supplier_id = excluded.supplier_id, sourcing_reference = excluded.sourcing_reference,
    wholesale_cents = excluded.wholesale_cents, shipping_cents = excluded.shipping_cents,
    fulfillment_cents = excluded.fulfillment_cents, available_units = inventory.available_units + p_units, enabled = excluded.enabled
  returning available_units into available;
  if available + (select count(*) from public.orders where listing_id=item.id and is_official and status='pending') > 10000 then
    raise exception 'Available stock plus pending reservations cannot exceed 10000';
  end if;
  update public.sneaker_listings set status = case when p_enabled and available > 0 then 'active' else 'queued' end
  where id = item.id;
  return item.id;
end
$$;

create or replace function public.soldkicks_create_dropship_listing(p_seller uuid,p_item jsonb,p_supplier jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare listing uuid;
begin
  if not exists(select 1 from public.marketplace_profiles where id=p_seller and seller_verified for share) then
    raise exception 'Complete seller verification before listing';
  end if;
  insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,us_size,size_system,footwear_sizing,footwear_category,main_color,
    condition,box_status,description,price_cents,retail_price_cents,photo_urls,status,listing_type)
  values(p_seller,p_item->>'brand',p_item->>'model_name',coalesce(p_item->>'style_code_sku',''),
    (p_item->>'us_size')::numeric,p_item->>'size_system',p_item->>'footwear_sizing',p_item->>'footwear_category',p_item->>'main_color',p_item->>'condition',p_item->>'box_status',
    p_item->>'description',(p_item->>'price_cents')::integer,(p_item->>'retail_price_cents')::integer,
    array(select jsonb_array_elements_text(p_item->'photo_urls')),'queued','buy_now')
  returning id into listing;
  perform soldkicks_fulfillment_private.set_supplier(listing,p_supplier);
  update public.sneaker_listings set status='active' where id=listing;
  return listing;
end $$;

create or replace function public.relist_storefront_bid(
  p_seller uuid,p_listing uuid,p_starts_at timestamptz,p_duration_seconds integer
)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  successor uuid;
  moment timestamptz;
  starts timestamptz;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  moment := clock_timestamp();
  if item.id is null or item.seller_id is distinct from p_seller or item.storefront_starts_at is null
     or item.status<>'active' then raise exception 'This storefront bid is unavailable'; end if;
  if item.ends_at>moment and not public.storefront_start_is_suppressed(item.id) then
    raise exception 'Wait until the storefront bid has closed';
  end if;
  if exists(select 1 from public.storefront_preview_settlements where listing_id=p_listing and state<>'expired')
    or (not exists(select 1 from public.storefront_preview_settlements where listing_id=p_listing)
      and item.ends_at>moment-interval '24 hours' and exists(
        select 1 from public.bids b join public.storefront_preview_bid_consents c on c.bid_id=b.id
        where b.listing_id=p_listing and b.bidder_id=item.high_bidder_id and b.amount_cents=item.high_bid_cents
      )) then
    raise exception 'Wait until the storefront preview payment is resolved before relisting';
  end if;
  if not exists(select 1 from public.marketplace_profiles where id=p_seller and seller_verified) then
    raise exception 'Complete seller verification before relisting';
  end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status not in ('expired','failed','cancelled')) then
    raise exception 'This listing already has a checkout or an order';
  end if;
  if exists(select 1 from public.sneaker_listings where storefront_relisted_from=p_listing) then
    raise exception 'This storefront bid has already been relisted';
  end if;
  if p_duration_seconds is null or p_duration_seconds not between 30 and 604800 then
    raise exception 'Choose a duration from 30 seconds to 7 days';
  end if;
  if p_starts_at is not null and (not pg_catalog.isfinite(p_starts_at) or p_starts_at<moment-interval '5 seconds') then
    raise exception 'Choose a start time in the future or start now';
  end if;
  starts := greatest(moment,p_starts_at);

  -- Copy merchandise, not bids, payments, ownership, or the old timer.
  insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,size_system,footwear_sizing,footwear_category,
    main_color,us_size,condition,box_status,photo_urls,listing_type,price_cents,status,
    description,retail_price_cents,product_category,apparel_size,storefront_starts_at,
    storefront_duration_seconds,ends_at,storefront_relisted_from)
  values(p_seller,item.brand,item.model_name,item.style_code_sku,item.size_system,item.footwear_sizing,item.footwear_category,
    item.main_color,item.us_size,item.condition,item.box_status,item.photo_urls,'timed_auction',
    item.price_cents,'active',item.description,item.retail_price_cents,item.product_category,
    item.apparel_size,starts,p_duration_seconds,starts+p_duration_seconds*interval '1 second',item.id)
  returning id into successor;
  return successor;
end $$;

create or replace function public.create_seller_inventory_variants(p_seller uuid,p_item jsonb,p_variants jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v record; group_id uuid:=gen_random_uuid(); child uuid; first_child uuid; first_stocked uuid;
begin
  perform public.check_sneaker_inventory_variant_input(p_item,p_variants);
  if not exists(select 1 from public.marketplace_profiles p where p.id=p_seller and p.seller_verified for share)
    or public.marketplace_account_is_banned(p_seller) or public.marketplace_user_trade_restricted(p_seller)
    then raise exception 'Seller inventory cannot be posted by this account'; end if;
  for v in select * from jsonb_to_recordset(p_variants)
    as x(footwear_sizing text,size_system text,us_size numeric,price_cents integer,available_units integer) loop
    insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,us_size,size_system,footwear_sizing,footwear_category,main_color,
      condition,box_status,description,price_cents,retail_price_cents,photo_urls,status,listing_type,listing_group_id,variant_quantity)
    values(p_seller,p_item->>'brand',p_item->>'model_name',coalesce(p_item->>'style_code_sku',''),
      v.us_size,v.size_system,v.footwear_sizing,p_item->>'footwear_category',p_item->>'main_color',p_item->>'condition',p_item->>'box_status',
      p_item->>'description',v.price_cents,(p_item->>'retail_price_cents')::integer,
      array(select jsonb_array_elements_text(p_item->'photo_urls')),
      case when v.available_units>0 then 'active' else 'queued' end,'buy_now',group_id,v.available_units)
    returning id into child;
    first_child:=coalesce(first_child,child);
    if v.available_units>0 then first_stocked:=coalesce(first_stocked,child); end if;
  end loop;
  return coalesce(first_stocked,first_child);
end $$;

create or replace function public.check_sneaker_inventory_variant_input(p_item jsonb,p_variants jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare v record;
begin
  if p_item is null or jsonb_typeof(p_item) is distinct from 'object'
     or p_variants is null or jsonb_typeof(p_variants) is distinct from 'array' then
    raise exception 'Add between 1 and 16 unique size rows';
  end if;
  if jsonb_array_length(p_variants) not between 1 and 16 then
    raise exception 'Add between 1 and 16 unique size rows';
  end if;
  for v in select * from jsonb_to_recordset(p_variants)
    as x(footwear_sizing text,size_system text,us_size numeric,price_cents integer,available_units integer) loop
    if (p_item->>'footwear_category' is not distinct from 'kids' and
        (v.footwear_sizing is not null or (v.size_system='US' and v.us_size not between 4 and 7) or
         (v.size_system='EU' and v.us_size not between 36 and 40)))
       or (p_item->>'footwear_category' is distinct from 'kids' and (v.footwear_sizing is null or v.footwear_sizing not in ('mens','womens')))
       or v.size_system is null or v.size_system not in ('US','EU')
       or v.us_size is null or mod(v.us_size,0.5)<>0
       or (v.size_system='US' and v.us_size not between 4 and 16)
       or (v.size_system='EU' and v.us_size not between 36 and 51)
       or v.price_cents is null or v.price_cents not between 500 and 1000000
       or v.available_units is null or v.available_units not between 0 and 10000
    then raise exception 'Each size needs a valid sizing label, size scale, price, and available quantity'; end if;
  end loop;
  if exists(select 1 from jsonb_to_recordset(p_variants) as x(footwear_sizing text,size_system text,us_size numeric)
    group by x.footwear_sizing,x.size_system,x.us_size having count(*)>1)
  then raise exception 'Each sizing label, scale, and size combination can only be entered once'; end if;
end $$;

drop function public.seller_storefront_grouped_listing_ids(uuid,uuid,integer,integer);

create or replace function public.seller_storefront_grouped_listing_ids(
  p_seller uuid, p_excluded uuid, p_limit integer, p_offset integer, p_footwear_filter text default null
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
      and public.footwear_category_matches(l.footwear_category,p_footwear_filter)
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

revoke all on function public.seller_storefront_grouped_listing_ids(uuid,uuid,integer,integer,text) from public;
grant execute on function public.seller_storefront_grouped_listing_ids(uuid,uuid,integer,integer,text) to anon,authenticated,service_role;

drop function public.official_storefront_grouped_listing_ids(uuid,integer,integer);

create or replace function public.official_storefront_grouped_listing_ids(
  p_excluded uuid, p_limit integer, p_offset integer, p_footwear_filter text default null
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
      and public.footwear_category_matches(l.footwear_category,p_footwear_filter)
      and l.id is distinct from p_excluded
      and (l.listing_group_id is null or l.listing_group_id is distinct from (select e.listing_group_id from excluded e))
  )
  select r.id from ranked r where r.group_rank=1 order by r.group_at desc,r.id desc
  limit least(greatest(coalesce(p_limit,24),1),200)
  offset least(greatest(coalesce(p_offset,0),0),24000000);
$$;

revoke all on function public.official_storefront_grouped_listing_ids(uuid,integer,integer,text) from public;
grant execute on function public.official_storefront_grouped_listing_ids(uuid,integer,integer,text) to anon,authenticated,service_role;

create or replace function public.home_sneakers(p_official boolean, p_limit integer, p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with cards as (
    select distinct on (coalesce(l.listing_group_id,l.id)) l.id,l.seller_id,l.created_at
    from public.sneaker_listings l
    where l.is_official=p_official and l.status='active' and l.listing_type='buy_now'
      and (l.is_official or l.variant_quantity is null or l.variant_quantity>0)
    order by coalesce(l.listing_group_id,l.id),l.price_cents,l.id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id', l.id, 'seller_id', l.seller_id, 'listing_group_id',l.listing_group_id,'brand', l.brand, 'model_name', l.model_name,
      'photo_urls', l.photo_urls, 'price_cents', l.price_cents, 'us_size', l.us_size, 'size_system', l.size_system,
      'footwear_sizing',l.footwear_sizing,'footwear_category',l.footwear_category,'product_category', l.product_category, 'apparel_size', l.apparel_size,
      'seller', jsonb_build_object('username', p.username))
    order by l.created_at desc, l.id desc), '[]'::jsonb)
  from (
    select candidates.id, candidates.created_at
    from (
      (select distinct on (seller_id) id, seller_id, created_at
       from cards
       where not p_official
       order by seller_id, created_at desc, id desc)
      union all
      (select id, seller_id, created_at from cards
       where p_official)
    ) candidates
    order by created_at desc, id desc
    limit greatest(0,least(p_limit,201)) offset greatest(0,p_offset)
  ) page
  join public.sneaker_listings l on l.id = page.id
  join public.marketplace_profiles p on p.id = l.seller_id
$$;

create or replace function public.home_independent_sneakers(p_limit integer, p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  with fixed_cards as materialized (
    select distinct on (coalesce(l.listing_group_id,l.id)) l.id,l.seller_id,l.created_at
    from public.sneaker_listings l
    where not l.is_official and l.status='active' and l.listing_type='buy_now'
      and (l.variant_quantity is null or l.variant_quantity>0)
    order by coalesce(l.listing_group_id,l.id),l.price_cents,l.id
  ), fixed_leaders as (
    select distinct on (seller_id) id, seller_id, created_at
    from fixed_cards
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
         from fixed_cards
         where seller_id=leader.seller_id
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
    jsonb_build_object('id', l.id, 'seller_id', l.seller_id, 'listing_group_id', l.listing_group_id, 'brand', l.brand, 'model_name', l.model_name,
      'photo_urls', l.photo_urls, 'price_cents', l.price_cents, 'us_size', l.us_size, 'size_system', l.size_system,
      'footwear_sizing',l.footwear_sizing,'footwear_category',l.footwear_category,'product_category', l.product_category, 'apparel_size', l.apparel_size,
      'top_seller_bid', page.featured_timed, 'ends_at', l.ends_at, 'high_bid_cents', l.high_bid_cents,
      'seller', jsonb_build_object('username', p.username))
    order by page.round,page.seller_order),'[]'::jsonb)
  from page
  join public.sneaker_listings l on l.id=page.id
  join public.marketplace_profiles p on p.id=l.seller_id
$$;

create or replace function public.marketplace_rotated_items(
  p_category text, p_type text, p_search text, p_limit integer, p_offset integer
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
      and l.product_category=p_category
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

drop function public.get_listing_variant_options(uuid);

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

commit;
