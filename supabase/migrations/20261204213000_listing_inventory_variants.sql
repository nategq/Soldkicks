begin;
set local lock_timeout='5s';

-- Existing listing IDs and checkout/order foreign keys are unchanged. Each size
-- owns one stock row; the nullable group ties size rows into one product.
alter table public.sneaker_listings add column listing_group_id uuid,
  add column variant_quantity integer,
  add constraint sneaker_listing_variant_shape check (
    (listing_group_id is null and variant_quantity is null) or
    (listing_group_id is not null and listing_type='buy_now' and product_category='sneakers'
      and footwear_sizing is not null and footwear_sizing in ('mens','womens')
      and not is_dropship and stream_id is null and ends_at is null
      and ((is_official and variant_quantity is null)
        or (not is_official and variant_quantity is not null and variant_quantity between 0 and 10000))
    )
  );
create unique index sneaker_variant_group_size on public.sneaker_listings(listing_group_id,footwear_sizing,size_system,us_size)
  where listing_group_id is not null;

alter table public.orders add column quantity integer not null default 1,
  add column unit_price_cents integer,
  add constraint order_variant_quantity_shape check (
    quantity between 1 and 10000 and ((
      unit_price_cents is not null and unit_price_cents between 500 and 1000000
      and is_official and payment_livemode is true
      and amount_cents = unit_price_cents::bigint * quantity and amount_cents <= 1000000
    ) or (unit_price_cents is null and quantity=1))
  );
grant select (quantity,unit_price_cents) on public.orders to authenticated;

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

create function public.guard_order_variant_snapshot() returns trigger
language plpgsql security invoker set search_path='' as $$
declare grouped boolean;
begin
  if tg_op='UPDATE' then
    if row(new.quantity,new.unit_price_cents) is distinct from row(old.quantity,old.unit_price_cents)
       or (old.unit_price_cents is not null and
          row(new.listing_id,new.amount_cents,new.seller_id,new.buyer_id,new.sneaker_size,new.sneaker_size_system,new.sneaker_footwear_sizing)
           is distinct from row(old.listing_id,old.amount_cents,old.seller_id,old.buyer_id,old.sneaker_size,old.sneaker_size_system,old.sneaker_footwear_sizing))
    then raise exception 'Order purchase quantity and unit price cannot change'; end if;
  else
    select l.listing_group_id is not null into grouped from public.sneaker_listings l where l.id=new.listing_id;
    if coalesce(grouped,false) is distinct from (new.unit_price_cents is not null) then
      raise exception 'Choose a valid size and quantity for this checkout';
    end if;
  end if;
  return new;
end $$;
create trigger guard_order_variant_snapshot before insert or update on public.orders
  for each row execute function public.guard_order_variant_snapshot();

create function public.guard_official_inventory_capacity() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.supplier_id is not null and exists(select 1 from public.sneaker_listings l
    where l.id=new.listing_id and l.listing_group_id is not null) then
    raise exception 'A grouped Official drop requires in-hand inventory';
  end if;
  if new.available_units + (select coalesce(sum(o.quantity),0) from public.orders o
    where o.listing_id=new.listing_id and o.is_official and o.status='pending') > 10000 then
    raise exception 'Available stock plus pending reservations cannot exceed 10000';
  end if;
  return new;
end $$;
create trigger guard_official_inventory_capacity before insert or update of available_units,supplier_id on public.official_inventory
  for each row execute function public.guard_official_inventory_capacity();

create function public.check_sneaker_inventory_variant_input(p_item jsonb,p_variants jsonb)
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
    if v.footwear_sizing is null or v.footwear_sizing not in ('mens','womens')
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

-- Access is service-only: the application validates signed-in identity and photo
-- ownership/existence beforehand. A single transaction makes the whole group.
create function public.save_official_inventory_variants(
  p_admin uuid,p_item jsonb,p_variants jsonb,p_wholesale integer,p_shipping integer,
  p_fulfillment integer,p_reference text,p_enabled boolean
) returns uuid language plpgsql security invoker set search_path='' as $$
declare v record; group_id uuid:=gen_random_uuid(); child uuid; first_child uuid; first_stocked uuid;
begin
  perform public.check_sneaker_inventory_variant_input(p_item,p_variants);
  for v in select * from jsonb_to_recordset(p_variants)
    as x(footwear_sizing text,size_system text,us_size numeric,price_cents integer,available_units integer) loop
    child:=public.save_official_inventory(p_admin,null,p_item||jsonb_build_object(
      'footwear_sizing',v.footwear_sizing,'size_system',v.size_system,'us_size',v.us_size,'price_cents',v.price_cents),
      null,p_reference,p_wholesale,p_shipping,p_fulfillment,v.available_units,p_enabled);
    update public.sneaker_listings set listing_group_id=group_id where id=child;
    first_child:=coalesce(first_child,child);
    if v.available_units>0 then first_stocked:=coalesce(first_stocked,child); end if;
  end loop;
  return coalesce(first_stocked,first_child);
end $$;

create function public.create_seller_inventory_variants(p_seller uuid,p_item jsonb,p_variants jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v record; group_id uuid:=gen_random_uuid(); child uuid; first_child uuid; first_stocked uuid;
begin
  perform public.check_sneaker_inventory_variant_input(p_item,p_variants);
  if not exists(select 1 from public.marketplace_profiles p where p.id=p_seller and p.seller_verified for share)
    or public.marketplace_account_is_banned(p_seller) or public.marketplace_user_trade_restricted(p_seller)
    then raise exception 'Seller inventory cannot be posted by this account'; end if;
  for v in select * from jsonb_to_recordset(p_variants)
    as x(footwear_sizing text,size_system text,us_size numeric,price_cents integer,available_units integer) loop
    insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,us_size,size_system,footwear_sizing,main_color,
      condition,box_status,description,price_cents,retail_price_cents,photo_urls,status,listing_type,listing_group_id,variant_quantity)
    values(p_seller,p_item->>'brand',p_item->>'model_name',coalesce(p_item->>'style_code_sku',''),
      v.us_size,v.size_system,v.footwear_sizing,p_item->>'main_color',p_item->>'condition',p_item->>'box_status',
      p_item->>'description',v.price_cents,(p_item->>'retail_price_cents')::integer,
      array(select jsonb_array_elements_text(p_item->'photo_urls')),
      case when v.available_units>0 then 'active' else 'queued' end,'buy_now',group_id,v.available_units)
    returning id into child;
    first_child:=coalesce(first_child,child);
    if v.available_units>0 then first_stocked:=coalesce(first_stocked,child); end if;
  end loop;
  return coalesce(first_stocked,first_child);
end $$;

create function public.adjust_seller_inventory_variant(p_seller uuid,p_listing uuid,p_units integer)
returns integer language plpgsql security invoker set search_path='' as $$
declare units integer;
begin
  if p_units is null or p_units not between 0 and 10000 then raise exception 'Enter available stock from 0 to 10000'; end if;
  update public.sneaker_listings l set variant_quantity=p_units,status=case when p_units>0 then 'active' else 'queued' end
  where l.id=p_listing and l.seller_id=p_seller and not l.is_official and l.listing_group_id is not null
    and public.marketplace_listing_allows_new_trade(l.id,null)
    and not public.marketplace_user_trade_restricted(p_seller)
    and not exists(select 1 from public.orders o where o.listing_id=l.id and o.status='pending')
  returning variant_quantity into units;
  if not found then raise exception 'This size is unavailable'; end if;
  return units;
end $$;

create function public.get_listing_variant_options(p_listing uuid)
returns table(listing_id uuid,listing_group_id uuid,us_size numeric,size_system text,footwear_sizing text,price_cents integer,available_units integer)
language sql stable security invoker set search_path='' as $$
  select l.id,l.listing_group_id,l.us_size,l.size_system,l.footwear_sizing,l.price_cents,
    case when l.is_official then inv.available_units else l.variant_quantity end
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

create or replace function public.reserve_market_checkout(p_user uuid, p_listing uuid, p_room uuid,
  p_livemode boolean, p_official_enabled boolean)
returns public.orders language plpgsql security invoker set search_path = '' as $$
declare
  item public.sneaker_listings;
  stock public.official_inventory;
  purchase public.orders;
begin
  -- Fail closed before checking old pending sessions: these paths only know one unit.
  if exists(select 1 from public.sneaker_listings l where l.id=p_listing and l.listing_group_id is not null) then
    raise exception 'Choose a valid size and quantity for this checkout';
  end if;
  -- The existing live path locks the room before it locks the listing.
  if p_room is not null then
    purchase := public.reserve_checkout(p_user,p_listing,p_room);
  else
    select * into item from public.sneaker_listings where id = p_listing for update;
    if not coalesce(item.is_official,false) then
      purchase := public.reserve_checkout(p_user,p_listing,p_room);
    else
      if not p_official_enabled or item.seller_id = p_user then raise exception 'Official checkout is unavailable'; end if;
      select * into purchase from public.orders
        where listing_id = p_listing and buyer_id = p_user and is_official and status = 'pending';
      if found then
        if purchase.payment_livemode is distinct from p_livemode then raise exception 'Checkout payment mode changed'; end if;
        return purchase;
      end if;
      select * into stock from public.official_inventory where listing_id = p_listing for update;
      if not found or not stock.enabled or stock.available_units < 1 or item.status <> 'active' then
        raise exception 'This official drop is out of stock';
      end if;
      if stock.supplier_id is not null and not exists (
        select 1 from public.official_suppliers where id = stock.supplier_id and approved and active for share
      ) then raise exception 'This official drop is temporarily unavailable'; end if;

      insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
        checkout_expires_at,is_official,payment_livemode,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
      values (p_listing,p_user,item.seller_id,item.price_cents,0,'',clock_timestamp()+interval '55 minutes',
        true,p_livemode,concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1])
      returning * into purchase;
      insert into public.official_order_details(order_id,supplier_id,wholesale_cents,shipping_cents,fulfillment_cents)
      values (purchase.id,stock.supplier_id,stock.wholesale_cents,stock.shipping_cents,stock.fulfillment_cents);
      update public.official_inventory set available_units = available_units - 1 where listing_id = p_listing;
      if stock.available_units = 1 then
        update public.sneaker_listings set status = 'queued' where id = p_listing;
      end if;
      return purchase;
    end if;
  end if;

  if purchase.payment_livemode is not null and purchase.payment_livemode is distinct from p_livemode then
    raise exception 'Checkout payment mode changed';
  end if;
  -- Legacy sessions have their mode in their Stripe session ID.
  if purchase.payment_livemode is null and purchase.stripe_session_id is null then
    update public.orders set payment_livemode = p_livemode where id = purchase.id returning * into purchase;
  end if;
  return purchase;
end
$$;

create or replace function public.reserve_official_live_checkout(p_user uuid,p_listing uuid)
returns public.orders language plpgsql set search_path='' as $$
declare item public.sneaker_listings; purchase public.orders;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found or not public.marketplace_listing_allows_new_trade(p_listing,p_user) or not item.is_official or item.listing_type<>'buy_now' or item.seller_id=p_user
    or item.listing_group_id is not null then
    raise exception 'Official checkout is unavailable';
  end if;
  -- Only release reservations that could never have handed a Checkout URL to a
  -- buyer. Bound sessions require an authoritative Stripe expiry event instead.
  update public.orders set status='expired'
    where listing_id=p_listing and is_official and payment_livemode is true
      and status='pending' and stripe_session_id is null
      and checkout_expires_at<=clock_timestamp();
  -- Reuse the existing inventory lock, immutable cost snapshot, and stock checks.
  purchase:=public.reserve_market_checkout(p_user,p_listing,null,true,true);
  if not purchase.is_official or purchase.payment_livemode is distinct from true
    or purchase.fee_cents<>0 or coalesce(purchase.stripe_account_id,'')<>'' then
    raise exception 'Official checkout is unavailable';
  end if;
  return purchase;
end $$;

-- A new, explicit grouped path. Legacy reservation stays callable for existing
-- non-variant products; the order trigger makes legacy entry points fail closed
-- for variants. No grouped seller or upstream on-demand charges are allowed.
create function public.reserve_official_live_checkout(p_user uuid,p_listing uuid,p_quantity integer)
returns public.orders language plpgsql security invoker set search_path='' as $$
declare item public.sneaker_listings; stock public.official_inventory; purchase public.orders;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found or p_user is null or p_quantity is null or p_quantity not between 1 and 10000
    or item.listing_group_id is null or not item.is_official or item.is_dropship
    or item.listing_type<>'buy_now' or item.seller_id=p_user
    or not public.marketplace_listing_allows_new_trade(p_listing,p_user) then
    raise exception 'Official size checkout is unavailable';
  end if;
  -- A reserved order with a Stripe session only expires on provider evidence.
  -- Do not wait for an order row held by a concurrent provider callback.
  update public.orders set status='expired' where id in (
    select id from public.orders where listing_id=p_listing and is_official and unit_price_cents is not null
      and payment_livemode is true and status='pending' and stripe_session_id is null
      and checkout_expires_at<=clock_timestamp() for update skip locked
  );
  -- The expiry trigger can make a previously sold-out size active again.
  select * into item from public.sneaker_listings where id=p_listing;
  select * into purchase from public.orders
    where listing_id=p_listing and buyer_id=p_user and is_official and status='pending';
  if found then
    if purchase.quantity<>p_quantity or purchase.unit_price_cents is null or purchase.payment_livemode is not true then
      raise exception 'A checkout is already open for this size. Finish it or wait for it to expire.';
    end if;
    return purchase;
  end if;
  select * into stock from public.official_inventory where listing_id=p_listing for update;
  if not found or not stock.enabled or stock.supplier_id is not null or stock.available_units<p_quantity or item.status<>'active' then
    raise exception 'Not enough pairs are available in this size';
  end if;
  if item.price_cents::bigint*p_quantity>1000000 then raise exception 'This checkout exceeds the $10,000 order limit'; end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
    checkout_expires_at,is_official,payment_livemode,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo,
    quantity,unit_price_cents)
  values(p_listing,p_user,item.seller_id,item.price_cents*p_quantity,0,'',clock_timestamp()+interval '55 minutes',true,true,
    concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1],p_quantity,item.price_cents)
  returning * into purchase;
  insert into public.official_order_details(order_id,supplier_id,wholesale_cents,shipping_cents,fulfillment_cents)
    values(purchase.id,null,stock.wholesale_cents*p_quantity,stock.shipping_cents*p_quantity,stock.fulfillment_cents*p_quantity);
  update public.official_inventory set available_units=available_units-p_quantity where listing_id=p_listing;
  if stock.available_units=p_quantity then update public.sneaker_listings set status='queued' where id=p_listing; end if;
  return purchase;
end $$;

create or replace function public.restore_official_stock()
returns trigger language plpgsql security invoker set search_path='' as $$
declare published boolean;
begin
  perform 1 from public.sneaker_listings where id=new.listing_id for update;
  update public.official_inventory set available_units=available_units+new.quantity where listing_id=new.listing_id
    returning enabled into published;
  if published then
    update public.sneaker_listings set status='active' where id=new.listing_id and moderated_at is null and live_moderated_at is null;
  end if;
  return new;
end $$;

revoke execute on function public.guard_sneaker_variant_identity(),public.guard_order_variant_snapshot(),
  public.guard_official_inventory_capacity(),public.check_sneaker_inventory_variant_input(jsonb,jsonb),
  public.save_official_inventory_variants(uuid,jsonb,jsonb,integer,integer,integer,text,boolean),
  public.create_seller_inventory_variants(uuid,jsonb,jsonb),public.adjust_seller_inventory_variant(uuid,uuid,integer),
  public.get_listing_variant_options(uuid),public.reserve_official_live_checkout(uuid,uuid,integer)
  from public,anon,authenticated;
grant execute on function public.check_sneaker_inventory_variant_input(jsonb,jsonb),
  public.save_official_inventory_variants(uuid,jsonb,jsonb,integer,integer,integer,text,boolean),
  public.create_seller_inventory_variants(uuid,jsonb,jsonb),public.adjust_seller_inventory_variant(uuid,uuid,integer),
  public.get_listing_variant_options(uuid),public.reserve_official_live_checkout(uuid,uuid,integer)
  to service_role;


-- Select one lowest-priced, available size per product before pagination.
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
      'footwear_sizing',l.footwear_sizing,'product_category', l.product_category, 'apparel_size', l.apparel_size,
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
      'footwear_sizing',l.footwear_sizing,'product_category', l.product_category, 'apparel_size', l.apparel_size,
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
    'us_size',l.us_size,'size_system',l.size_system,'footwear_sizing',l.footwear_sizing,'product_category',l.product_category,'apparel_size',l.apparel_size,
    'seller',case when p.id is null then null else jsonb_build_object('username',p.username) end
  ) order by page.seller_round,page.display_slot),'[]'::jsonb)
  from page join public.sneaker_listings l on l.id=page.id
  left join public.marketplace_profiles p on p.id=l.seller_id
$$;

grant execute on function public.marketplace_rotated_items(text,text,text,integer,integer) to service_role;

commit;
