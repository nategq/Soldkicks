begin;
set local lock_timeout = '5s';

alter table public.sneaker_listings add column is_official boolean not null default false,
  add constraint official_fixed_price check (not is_official or
    (listing_type = 'buy_now' and stream_id is null and ends_at is null
      and high_bidder_id is null and high_bid_cents is null and buy_now_cents is null and status in ('active','queued')));

-- A restrictive policy also applies if another permissive owner policy is added.
create policy independent_listing_insert on public.sneaker_listings as restrictive
  for insert to anon, authenticated with check (not is_official);
create policy independent_listing_update on public.sneaker_listings as restrictive
  for update to anon, authenticated using (not is_official) with check (not is_official);
create policy independent_listing_delete on public.sneaker_listings as restrictive
  for delete to anon, authenticated using (not is_official);

create index independent_seller_feed on public.sneaker_listings(seller_id, created_at desc, id desc)
  where status = 'active' and listing_type = 'buy_now' and not is_official;
create index official_feed on public.sneaker_listings(created_at desc, id desc)
  where status = 'active' and is_official;

create function public.home_sneakers(p_official boolean, p_limit integer, p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(
    jsonb_build_object('id', l.id, 'seller_id', l.seller_id, 'brand', l.brand, 'model_name', l.model_name,
      'photo_urls', l.photo_urls, 'price_cents', l.price_cents, 'us_size', l.us_size, 'size_system', l.size_system,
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
revoke all on function public.home_sneakers(boolean,integer,integer) from public, anon, authenticated;
grant execute on function public.home_sneakers(boolean,integer,integer) to anon, authenticated, service_role;

create table public.official_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 160),
  contact text not null default '' check (length(contact) <= 1000),
  approved boolean not null default false,
  active boolean not null default true
);
create table public.official_inventory (
  listing_id uuid primary key references public.sneaker_listings(id),
  supplier_id uuid references public.official_suppliers(id),
  sourcing_reference text not null check (length(trim(sourcing_reference)) between 1 and 1000),
  wholesale_cents integer not null check (wholesale_cents between 0 and 1000000),
  shipping_cents integer not null check (shipping_cents between 0 and 1000000),
  fulfillment_cents integer not null check (fulfillment_cents between 0 and 1000000),
  available_units integer not null check (available_units between 0 and 10000),
  enabled boolean not null
);

alter table public.orders add column is_official boolean not null default false,
  add column payment_livemode boolean,
  add constraint official_order_payment_route check (not is_official or
    (fee_cents = 0 and stripe_account_id = '' and payment_livemode is not null));
create unique index one_independent_order on public.orders(listing_id)
  where not is_official and status in ('pending','paid','awaiting_shipment','shipped','delivered');
drop index public.one_order;
create unique index one_official_pending_per_buyer on public.orders(listing_id,buyer_id)
  where is_official and status = 'pending';

create table public.official_order_details (
  order_id uuid primary key references public.orders(id),
  supplier_id uuid references public.official_suppliers(id),
  wholesale_cents integer not null check (wholesale_cents >= 0),
  shipping_cents integer not null check (shipping_cents >= 0),
  fulfillment_cents integer not null check (fulfillment_cents >= 0),
  payment_intent_id text unique,
  processing_fee_cents integer,
  refunded_cents integer not null default 0 check (refunded_cents >= 0),
  assigned_at timestamptz
);
create index official_inventory_supplier on public.official_inventory(supplier_id);
create index official_order_supplier on public.official_order_details(supplier_id);
alter table public.official_suppliers enable row level security;
alter table public.official_inventory enable row level security;
alter table public.official_order_details enable row level security;
revoke all on public.official_suppliers, public.official_inventory, public.official_order_details from public, anon, authenticated;
grant select, insert, update on public.official_suppliers, public.official_inventory, public.official_order_details to service_role;

create function public.check_order_inventory_owner()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.is_official is distinct from (select is_official from public.sneaker_listings where id = new.listing_id) then
    raise exception 'Listing ownership changed or checkout is unavailable';
  end if;
  return new;
end
$$;
create trigger check_order_inventory_owner before insert on public.orders
  for each row when (new.listing_id is not null) execute function public.check_order_inventory_owner();

create function public.save_official_inventory(p_admin uuid, p_listing uuid, p_item jsonb,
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
    insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,us_size,size_system,
      condition,box_status,main_color,description,price_cents,photo_urls,status,listing_type,is_official)
    values (p_admin,p_item->>'brand',p_item->>'model_name',coalesce(p_item->>'style_code_sku',''),
      (p_item->>'us_size')::numeric,p_item->>'size_system',p_item->>'condition',p_item->>'box_status',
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

create function public.set_official_supplier(p_supplier uuid, p_name text, p_contact text, p_approved boolean, p_active boolean)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare supplier uuid;
begin
  if p_supplier is null then
    insert into public.official_suppliers(name,contact,approved,active)
    values (p_name,p_contact,p_approved,p_active) returning id into supplier;
  else
    update public.official_suppliers set name=p_name,contact=p_contact,approved=p_approved,active=p_active
    where id=p_supplier returning id into supplier;
  end if;
  if supplier is null then raise exception 'Supplier not found'; end if;
  return supplier;
end
$$;

create or replace function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; purchase public.orders; seller public.marketplace_profiles; amount integer; room public.live_streams; moment timestamptz;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or item.is_official or item.status <> 'active' or item.seller_id=p_user then raise exception 'Listing is unavailable'; end if;
  select * into purchase from public.orders where listing_id=p_listing and status='pending';
  if purchase.id is not null then
    if purchase.buyer_id <> p_user then raise exception 'Another checkout is in progress'; end if;
    return purchase;
  end if;
  moment := clock_timestamp();
  -- A winning bid was placed while the room was live and can be settled after it ends.
  if item.listing_type='live_auction' and (item.ends_at is null or item.ends_at > moment) then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.listing_type='buy_now' then amount:=item.price_cents;
  elsif item.ends_at <= moment then
    if item.high_bidder_id is distinct from p_user then raise exception 'Checkout is reserved for the auction winner'; end if;
    amount:=item.high_bid_cents;
  elsif item.listing_type='timed_auction' and item.high_bidder_id is null then amount:=item.buy_now_cents;
  end if;
  if amount is null then raise exception 'Buy Now is unavailable'; end if;
  select * into seller from public.marketplace_profiles where id=item.seller_id;
  if not seller.seller_verified then raise exception 'Seller cannot accept payments'; end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
  values(p_listing,p_user,item.seller_id,amount,round(amount*0.07),seller.stripe_account_id,clock_timestamp()+interval '45 minutes')
  returning * into purchase;
  return purchase;
end $$;

create function public.reserve_market_checkout(p_user uuid, p_listing uuid, p_room uuid,
  p_livemode boolean, p_official_enabled boolean)
returns public.orders language plpgsql security invoker set search_path = '' as $$
declare
  item public.sneaker_listings;
  stock public.official_inventory;
  purchase public.orders;
begin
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

create function public.restore_official_stock()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare published boolean;
begin
  perform 1 from public.sneaker_listings where id = new.listing_id for update;
  update public.official_inventory set available_units = available_units + 1 where listing_id = new.listing_id
    returning enabled into published;
  if published then update public.sneaker_listings set status = 'active' where id = new.listing_id; end if;
  return new;
end
$$;
create trigger restore_official_stock after update of status on public.orders for each row
  when (old.is_official and old.status = 'pending' and new.status = 'expired')
  execute function public.restore_official_stock();

create function public.complete_official_checkout(p_order uuid, p_session text, p_amount integer,
  p_shipping jsonb, p_buyer_name text, p_email text, p_intent text, p_livemode boolean, p_processing_fee integer, p_refunded integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare purchase public.orders;
begin
  select * into purchase from public.orders where id = p_order for update;
  if not found or not purchase.is_official or purchase.payment_livemode is distinct from p_livemode
    or purchase.amount_cents is distinct from p_amount or nullif(p_session,'') is null or nullif(p_intent,'') is null
    or (purchase.stripe_session_id is not null and purchase.stripe_session_id <> p_session)
    or purchase.status not in ('pending','paid','awaiting_shipment','shipped','delivered') then
    raise exception 'Official payment mismatch';
  end if;
  update public.official_order_details set payment_intent_id = p_intent,
    processing_fee_cents = coalesce(p_processing_fee,processing_fee_cents),
    refunded_cents = greatest(refunded_cents,p_refunded)
  where order_id = p_order and (payment_intent_id is null or payment_intent_id = p_intent)
    and p_refunded between 0 and purchase.amount_cents;
  if not found then raise exception 'Official payment intent mismatch'; end if;
  if purchase.status in ('awaiting_shipment','shipped','delivered') then return false; end if;
  update public.orders set status='awaiting_shipment', stripe_session_id=p_session, shipping=p_shipping,
    checkout_buyer_name=p_buyer_name,buyer_email=p_email where id=p_order;
  return true;
end
$$;

create function public.record_official_payment(p_order uuid, p_intent text, p_processing_fee integer, p_refunded integer)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  update public.official_order_details d set payment_intent_id = p_intent,
    processing_fee_cents = coalesce(p_processing_fee,d.processing_fee_cents),
    refunded_cents = greatest(d.refunded_cents,p_refunded)
  from public.orders o where d.order_id = p_order and o.id = d.order_id
    and (d.payment_intent_id is null or d.payment_intent_id = p_intent)
    and p_refunded between 0 and o.amount_cents;
  if not found then raise exception 'Official payment could not be reconciled'; end if;
end
$$;

create function public.fulfill_official_order(p_order uuid, p_supplier uuid, p_carrier text, p_tracking text)
returns void language plpgsql security invoker set search_path = '' as $$
declare purchase public.orders;
begin
  select * into purchase from public.orders where id=p_order for update;
  if not found or not purchase.is_official or purchase.status not in ('paid','awaiting_shipment')
    or not exists (select 1 from public.official_order_details where order_id=p_order and refunded_cents < purchase.amount_cents) then
    raise exception 'This order is unavailable for fulfillment';
  end if;
  if p_supplier is not null and not exists (
    select 1 from public.official_suppliers where id=p_supplier and approved and active for share
  ) then raise exception 'Choose an approved, active supplier'; end if;
  if p_carrier is not null then
    if p_tracking is null or not coalesce(case p_carrier
      when 'USPS' then p_tracking ~ '^(9[0-9]{19,21}|[0-9]{20}|[A-Z]{2}[0-9]{9}[A-Z]{2})$'
      when 'UPS' then p_tracking ~ '^(1Z[A-Z0-9]{16}|[0-9]{9}|[0-9]{12}|T[0-9]{10})$'
      when 'FedEx' then p_tracking ~ '^([0-9]{12}|[0-9]{15}|[0-9]{20}|[0-9]{22})$'
      when 'Other' then p_tracking ~ '^[A-Z0-9][A-Z0-9-]{4,38}[A-Z0-9]$' and p_tracking ~ '[0-9]'
      else false end,false)
      or nullif(purchase.shipping->'address'->>'line1','') is null
      or nullif(purchase.shipping->'address'->>'country','') is null then
        raise exception 'A shipping address and valid carrier tracking number are required';
    end if;
    update public.orders set status='shipped', shipping_carrier=p_carrier, tracking_number=p_tracking, shipped_at=now()
      where id=p_order;
  end if;
  update public.official_order_details set supplier_id=p_supplier, assigned_at=case when p_supplier is null then null else now() end
    where order_id=p_order;
end
$$;

revoke all on function public.check_order_inventory_owner(), public.restore_official_stock(),
  public.save_official_inventory(uuid,uuid,jsonb,uuid,text,integer,integer,integer,integer,boolean),
  public.set_official_supplier(uuid,text,text,boolean,boolean), public.reserve_market_checkout(uuid,uuid,uuid,boolean,boolean),
  public.complete_official_checkout(uuid,text,integer,jsonb,text,text,text,boolean,integer,integer),
  public.record_official_payment(uuid,text,integer,integer), public.fulfill_official_order(uuid,uuid,text,text)
  from public, anon, authenticated;
grant execute on function public.save_official_inventory(uuid,uuid,jsonb,uuid,text,integer,integer,integer,integer,boolean),
  public.set_official_supplier(uuid,text,text,boolean,boolean), public.reserve_market_checkout(uuid,uuid,uuid,boolean,boolean),
  public.complete_official_checkout(uuid,text,integer,jsonb,text,text,text,boolean,integer,integer),
  public.record_official_payment(uuid,text,integer,integer), public.fulfill_official_order(uuid,uuid,text,text) to service_role;

-- The regular seller dashboard cannot fulfill platform stock.
grant select (is_official) on public.orders to authenticated;
create or replace function public.seller_order_addresses()
returns table (order_id uuid, shipping jsonb)
language sql stable security definer set search_path = '' as $$
  select o.id, o.shipping
  from public.orders o
  where not o.is_official and o.seller_id = (select auth.uid()) and o.shipping is not null
    and o.status in ('paid','awaiting_shipment','shipped','delivered')
$$;

create or replace function public.ship_order(p_order uuid, p_carrier text, p_tracking text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_tracking is null or not coalesce(case p_carrier
    when 'USPS' then p_tracking ~ '^(9[0-9]{19,21}|[0-9]{20}|[A-Z]{2}[0-9]{9}[A-Z]{2})$'
    when 'UPS' then p_tracking ~ '^(1Z[A-Z0-9]{16}|[0-9]{9}|[0-9]{12}|T[0-9]{10})$'
    when 'FedEx' then p_tracking ~ '^([0-9]{12}|[0-9]{15}|[0-9]{20}|[0-9]{22})$'
    when 'Other' then p_tracking ~ '^[A-Z0-9][A-Z0-9-]{4,38}[A-Z0-9]$' and p_tracking ~ '[0-9]'
    else false end, false) then
    raise exception using errcode = '22023', message = 'Enter a valid tracking number for the selected carrier.';
  end if;
  update public.orders set status = 'shipped', shipping_carrier = p_carrier,
    tracking_number = p_tracking, shipped_at = now()
  where id = p_order and not is_official and seller_id = (select auth.uid()) and status in ('paid','awaiting_shipment')
    and nullif(shipping->'address'->>'line1', '') is not null
    and nullif(shipping->'address'->>'country', '') is not null;
  return found;
end $$;

-- Live sales and commissions exclude sandbox orders. Legacy sessions carry their mode in the Stripe ID.
create or replace function public.admin_metrics() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object(
 'users',(select count(*) from auth.users),
 'sellers',(select count(*) from public.marketplace_profiles where seller_verified),
 'today',(select count(*) from auth.users where created_at>=date_trunc('day',now())),
 'week',(select count(*) from auth.users where created_at>=now()-interval '7 days'),
 'month',(select count(*) from auth.users where created_at>=now()-interval '30 days'),
 'paid',(select count(*) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered')),
 'gross',(select coalesce(sum(amount_cents),0) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered') and coalesce(payment_livemode,left(stripe_session_id,8)='cs_live_') is true),
 'test_gross',(select coalesce(sum(amount_cents),0) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered') and coalesce(payment_livemode,left(stripe_session_id,8)='cs_live_') is false and (payment_livemode is not null or left(stripe_session_id,8)='cs_test_')),
 'fees',(select coalesce(sum(fee_cents),0) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered') and coalesce(payment_livemode,left(stripe_session_id,8)='cs_live_') is true),
 'test_fees',(select coalesce(sum(fee_cents),0) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered') and coalesce(payment_livemode,left(stripe_session_id,8)='cs_live_') is false and (payment_livemode is not null or left(stripe_session_id,8)='cs_test_')),
 'pending',(select count(*) from public.orders where status='pending'),
 'failed',(select count(*) from public.orders where status in ('failed','expired','cancelled')),
 'views',(select count(*) from public.page_views),
 'sessions',(select count(distinct session_id) from public.page_views),
 'duration',(select coalesce(avg(seconds),0) from (select sum(duration_seconds) seconds from public.page_views group by session_id) s),
 'sources',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select source as label,count(*) as value from public.page_views group by source) s),
 'pages',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select path as label,count(*) as value from public.page_views group by path order by count(*) desc limit 10) s),
 'trend',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select viewed_at::date::text as label,count(*) as value,count(distinct session_id) as visitors from public.page_views where viewed_at>=now()-interval '30 days' group by viewed_at::date order by viewed_at::date) s)
) $$;

create or replace function public.admin_terminal(p_range text) returns jsonb language sql stable security invoker set search_path='' as $$
with bounds as (select now() as finish, case p_range when '1H' then now()-interval '1 hour' when '24H' then now()-interval '24 hours' when '7D' then now()-interval '7 days' when '30D' then now()-interval '30 days' else least(now()-interval '1 day',coalesce((select min(created_at) from auth.users),now()),coalesce((select min(created_at) from public.orders),now()),coalesce((select min(viewed_at) from public.page_views),now())) end as start),
buckets as (select start+(finish-start)*i/60 as t,start+(finish-start)*(i+1)/60 as e from bounds cross join generate_series(0,59) i),
samples as (select b.t,b.e,g as sample from buckets b cross join lateral generate_series(b.t,b.e,(b.e-b.t)/4) g),
values_at as (select t,e,sample,(select count(distinct session_id) from public.page_views where viewed_at>sample-interval '75 seconds' and viewed_at<=sample) as traffic,(select count(*) from auth.users where created_at>=t and created_at<=sample and created_at<e) as signups,(select coalesce(sum(amount_cents),0)/100.0 from public.orders where status in ('paid','awaiting_shipment','shipped','delivered') and coalesce(payment_livemode,left(stripe_session_id,8)='cs_live_') is true and created_at>=t and created_at<=sample and created_at<e) as volume from samples),
candles as (select t, jsonb_build_object('open',(array_agg(traffic order by sample))[1],'high',max(traffic),'low',min(traffic),'close',(array_agg(traffic order by sample desc))[1]) traffic,jsonb_build_object('open',0,'high',max(signups),'low',0,'close',max(signups)) signups,jsonb_build_object('open',0,'high',max(volume),'low',0,'close',max(volume)) volume from values_at group by t),
recent as (select distinct on(session_id) session_id,path,viewed_at from public.page_views where viewed_at>now()-interval '75 seconds' order by session_id,viewed_at desc)
select jsonb_build_object('tracking',(select exists(select 1 from public.page_views)), 'online',(select count(*) from recent),'feed',(select coalesce(jsonb_agg(to_jsonb(r)),'[]') from (select path,viewed_at from recent order by viewed_at desc limit 20) r),'groups',(select coalesce(jsonb_object_agg(category,n),'{}') from (select case when path like '/live%' then 'Live rooms' when path like '/marketplace/%' or path like '/listing%' then 'Listings' when path='/marketplace' then 'Marketplace' else 'Other' end category,count(*) n from recent group by 1) s),'points',(select coalesce(jsonb_agg(to_jsonb(c) order by t),'[]') from candles c)) $$;

commit;
