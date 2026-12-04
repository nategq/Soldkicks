begin;

-- Only fulfillment type and the estimated time to ship are public.
alter table public.sneaker_listings
  add column is_dropship boolean not null default false,
  add column shipping_min_days smallint,
  add column shipping_max_days smallint,
  add constraint soldkicks_dropship_listing_shape check (
    (not is_dropship and shipping_min_days is null and shipping_max_days is null)
    or (is_dropship and listing_type='buy_now' and shipping_min_days is not null and shipping_max_days is not null
      and shipping_min_days between 1 and 30 and shipping_max_days between shipping_min_days and 30)
  );
alter table public.orders add column is_dropship boolean not null default false;
grant select (is_dropship) on public.orders to authenticated;

create schema if not exists soldkicks_fulfillment_private;
revoke all on schema soldkicks_fulfillment_private from public, anon, authenticated;
grant usage on schema soldkicks_fulfillment_private to service_role;

create table soldkicks_fulfillment_private.listing_suppliers (
  listing_id uuid primary key references public.sneaker_listings(id) on delete cascade,
  supplier_name text not null check (char_length(supplier_name) between 1 and 160 and supplier_name !~ '[[:cntrl:]]'),
  supplier_url text check (char_length(supplier_url)<=500 and supplier_url ~ '^https://[^[:space:]]+$'),
  supplier_sku text not null check (char_length(supplier_sku) between 1 and 100 and supplier_sku !~ '[[:cntrl:]]'),
  supplier_cost_cents integer not null check (supplier_cost_cents between 0 and 1000000)
);
create table soldkicks_fulfillment_private.order_suppliers (
  order_id uuid primary key references public.orders(id) on delete cascade,
  supplier_name text not null,
  supplier_url text,
  supplier_sku text not null,
  supplier_cost_cents integer not null,
  shipping_min_days smallint not null,
  shipping_max_days smallint not null,
  supplier_order_id text check (char_length(supplier_order_id) between 1 and 100 and supplier_order_id !~ '[[:cntrl:]]'),
  fulfilled_by uuid,
  fulfilled_at timestamptz
);
alter table soldkicks_fulfillment_private.listing_suppliers enable row level security;
alter table soldkicks_fulfillment_private.order_suppliers enable row level security;
revoke all on all tables in schema soldkicks_fulfillment_private from public, anon, authenticated;
grant select,insert,update on all tables in schema soldkicks_fulfillment_private to service_role;

create function soldkicks_fulfillment_private.guard_listing_metadata() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if current_user in ('anon','authenticated') and (
    (tg_op='INSERT' and (new.is_dropship or new.shipping_min_days is not null or new.shipping_max_days is not null))
    or (tg_op='UPDATE' and (row(new.is_dropship,new.shipping_min_days,new.shipping_max_days)
      is distinct from row(old.is_dropship,old.shipping_min_days,old.shipping_max_days)))) then
    raise exception using errcode='42501',message='Supplier fulfillment must be set through SoldKicks.';
  end if;
  return new;
end $$;
create trigger soldkicks_guard_dropship_fields before insert or update on public.sneaker_listings
for each row execute function soldkicks_fulfillment_private.guard_listing_metadata();

create function soldkicks_fulfillment_private.flag_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  new.is_dropship:=coalesce((select is_dropship from public.sneaker_listings where id=new.listing_id),false);
  return new;
end $$;
create trigger soldkicks_flag_dropship_order before insert on public.orders
for each row execute function soldkicks_fulfillment_private.flag_order();

create function soldkicks_fulfillment_private.snapshot_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.is_dropship then
    insert into soldkicks_fulfillment_private.order_suppliers
      (order_id,supplier_name,supplier_url,supplier_sku,supplier_cost_cents,shipping_min_days,shipping_max_days)
    select new.id,s.supplier_name,s.supplier_url,s.supplier_sku,s.supplier_cost_cents,l.shipping_min_days,l.shipping_max_days
    from soldkicks_fulfillment_private.listing_suppliers s join public.sneaker_listings l on l.id=s.listing_id
    where s.listing_id=new.listing_id;
    if not found then raise exception 'Supplier details are unavailable'; end if;
  end if;
  return new;
end $$;
create trigger soldkicks_snapshot_dropship_order after insert on public.orders
for each row execute function soldkicks_fulfillment_private.snapshot_order();

create function soldkicks_fulfillment_private.set_supplier(p_listing uuid,p_supplier jsonb) returns void
language plpgsql security invoker set search_path='' as $$
begin
  insert into soldkicks_fulfillment_private.listing_suppliers
    (listing_id,supplier_name,supplier_url,supplier_sku,supplier_cost_cents)
  values (p_listing,trim(p_supplier->>'supplier_name'),nullif(trim(p_supplier->>'supplier_url'),''),
    trim(p_supplier->>'supplier_sku'),(p_supplier->>'supplier_cost_cents')::integer);
  update public.sneaker_listings set is_dropship=true,shipping_min_days=(p_supplier->>'shipping_min_days')::smallint,
    shipping_max_days=(p_supplier->>'shipping_max_days')::smallint where id=p_listing;
end $$;

create function public.soldkicks_create_dropship_listing(p_seller uuid,p_item jsonb,p_supplier jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare listing uuid;
begin
  if not exists(select 1 from public.marketplace_profiles where id=p_seller and seller_verified for share) then
    raise exception 'Complete seller verification before listing';
  end if;
  insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,us_size,size_system,main_color,
    condition,box_status,description,price_cents,retail_price_cents,photo_urls,status,listing_type)
  values(p_seller,p_item->>'brand',p_item->>'model_name',coalesce(p_item->>'style_code_sku',''),
    (p_item->>'us_size')::numeric,p_item->>'size_system',p_item->>'main_color',p_item->>'condition',p_item->>'box_status',
    p_item->>'description',(p_item->>'price_cents')::integer,(p_item->>'retail_price_cents')::integer,
    array(select jsonb_array_elements_text(p_item->'photo_urls')),'queued','buy_now')
  returning id into listing;
  perform soldkicks_fulfillment_private.set_supplier(listing,p_supplier);
  update public.sneaker_listings set status='active' where id=listing;
  return listing;
end $$;

create function public.soldkicks_create_official_dropship(p_admin uuid,p_item jsonb,p_details jsonb,p_supplier jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare listing uuid;
begin
  listing:=public.save_official_inventory(p_admin,null,p_item,(p_details->>'approved_supplier')::uuid,
    p_details->>'reference',(p_supplier->>'supplier_cost_cents')::integer,(p_details->>'shipping')::integer,
    (p_details->>'fulfillment')::integer,(p_details->>'units')::integer,(p_details->>'enabled')::boolean);
  perform soldkicks_fulfillment_private.set_supplier(listing,p_supplier);
  return listing;
end $$;

create function soldkicks_fulfillment_private.valid_tracking(p_carrier text,p_tracking text) returns boolean
language sql immutable set search_path='' as $$
  select coalesce(case p_carrier
    when 'USPS' then p_tracking ~ '^(9[0-9]{19,21}|[0-9]{20}|[A-Z]{2}[0-9]{9}[A-Z]{2})$'
    when 'UPS' then p_tracking ~ '^(1Z[A-Z0-9]{16}|[0-9]{9}|[0-9]{12}|T[0-9]{10})$'
    when 'FedEx' then p_tracking ~ '^([0-9]{12}|[0-9]{15}|[0-9]{20}|[0-9]{22})$'
    when 'Other' then p_tracking ~ '^[A-Z0-9][A-Z0-9-]{4,38}[A-Z0-9]$' and p_tracking ~ '[0-9]'
    else false end,false)
$$;

create or replace function public.ship_order(p_order uuid,p_carrier text,p_tracking text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if not soldkicks_fulfillment_private.valid_tracking(p_carrier,p_tracking) then
    raise exception using errcode='22023',message='Enter a valid tracking number for the selected carrier.';
  end if;
  update public.orders set status='shipped',shipping_carrier=p_carrier,tracking_number=p_tracking,shipped_at=now()
  where id=p_order and not is_official and not is_dropship and seller_id=(select auth.uid()) and status in ('paid','awaiting_shipment')
    and nullif(shipping->'address'->>'line1','') is not null and nullif(shipping->'address'->>'country','') is not null;
  return found;
end $$;

-- Only call via the trusted app after confirming the signed-in seller or configured admin.
create function public.soldkicks_fulfill_dropship(p_order uuid,p_actor uuid,p_admin boolean,p_supplier_order text,p_carrier text,p_tracking text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare purchase public.orders;
begin
  if p_actor is null or p_supplier_order is null or char_length(trim(p_supplier_order)) not between 1 and 100
    or p_supplier_order ~ '[[:cntrl:]]' or not soldkicks_fulfillment_private.valid_tracking(p_carrier,p_tracking) then
    raise exception using errcode='22023',message='Enter a supplier order ID and valid tracking number.';
  end if;
  select * into purchase from public.orders where id=p_order and is_dropship and
    (p_admin is true or (not is_official and seller_id=p_actor)) for update;
  if not found or purchase.status not in ('paid','awaiting_shipment')
    or nullif(purchase.shipping->'address'->>'line1','') is null or nullif(purchase.shipping->'address'->>'country','') is null
    or (purchase.is_official and not exists(select 1 from public.official_order_details
      where order_id=p_order and refunded_cents<purchase.amount_cents)) then return false; end if;
  update soldkicks_fulfillment_private.order_suppliers set supplier_order_id=trim(p_supplier_order),fulfilled_by=p_actor,fulfilled_at=now()
    where order_id=p_order and fulfilled_at is null;
  if not found then return false; end if;
  update public.orders set status='shipped',shipping_carrier=p_carrier,tracking_number=p_tracking,shipped_at=now() where id=p_order;
  return true;
end $$;

create function public.soldkicks_supplier_orders(p_actor uuid,p_admin boolean,p_orders uuid[])
returns table(order_id uuid,supplier_name text,supplier_url text,supplier_sku text,supplier_order_id text)
language sql stable security invoker set search_path='' as $$
  select d.order_id,d.supplier_name,d.supplier_url,d.supplier_sku,d.supplier_order_id
  from soldkicks_fulfillment_private.order_suppliers d join public.orders o on o.id=d.order_id
  where p_actor is not null and cardinality(p_orders) between 1 and 100 and o.id=any(p_orders)
    and o.status in ('paid','awaiting_shipment','shipped','delivered')
    and (p_admin is true or (not o.is_official and o.seller_id=p_actor))
$$;
revoke execute on function public.soldkicks_supplier_orders(uuid,boolean,uuid[]) from public, anon, authenticated;
grant execute on function public.soldkicks_supplier_orders(uuid,boolean,uuid[]) to service_role;

revoke execute on all functions in schema soldkicks_fulfillment_private from public, anon, authenticated;
grant execute on all functions in schema soldkicks_fulfillment_private to service_role;
revoke execute on function public.soldkicks_create_dropship_listing(uuid,jsonb,jsonb),
  public.soldkicks_create_official_dropship(uuid,jsonb,jsonb,jsonb),public.soldkicks_fulfill_dropship(uuid,uuid,boolean,text,text,text)
  from public, anon, authenticated;
grant execute on function public.soldkicks_create_dropship_listing(uuid,jsonb,jsonb),
  public.soldkicks_create_official_dropship(uuid,jsonb,jsonb,jsonb),public.soldkicks_fulfill_dropship(uuid,uuid,boolean,text,text,text)
  to service_role;
commit;
