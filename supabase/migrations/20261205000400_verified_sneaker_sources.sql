-- Preview: an active or familiar supplier is not evidence of authority to
-- resell its feed, dropship its goods, or promise domestic U.S. fulfillment.
create table soldkicks_fulfillment_private.source_verifications (
  supplier_id uuid primary key references public.official_suppliers(id) on delete cascade,
  authenticity_evidence text not null check (length(btrim(authenticity_evidence)) between 8 and 2000),
  us_fulfillment_evidence text not null check (length(btrim(us_fulfillment_evidence)) between 8 and 2000),
  seller_eligibility_evidence text not null check (length(btrim(seller_eligibility_evidence)) between 8 and 2000),
  catalog_rights_evidence text not null check (length(btrim(catalog_rights_evidence)) between 8 and 2000),
  reviewed_at timestamptz not null,
  valid_until timestamptz not null check (valid_until>reviewed_at and valid_until<=reviewed_at+interval '180 days')
);
alter table soldkicks_fulfillment_private.source_verifications enable row level security;
revoke all on soldkicks_fulfillment_private.source_verifications from public,anon,authenticated,service_role;
grant select on soldkicks_fulfillment_private.source_verifications to service_role;

create function soldkicks_fulfillment_private.source_is_verified(p_supplier uuid) returns boolean
language sql stable security definer set search_path='' as $fn$
  select exists(select 1 from soldkicks_fulfillment_private.source_verifications r
    where r.supplier_id=p_supplier and r.reviewed_at<=statement_timestamp() and r.valid_until>statement_timestamp());
$fn$;
revoke all on function soldkicks_fulfillment_private.source_is_verified(uuid) from public,anon,authenticated;
grant execute on function soldkicks_fulfillment_private.source_is_verified(uuid) to service_role;

create function soldkicks_fulfillment_private.guard_source_approval() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
  if new.approved and new.active and not soldkicks_fulfillment_private.source_is_verified(new.id) then
    raise exception 'Verify authenticity, domestic shipping, eligibility and catalog rights before approval.';
  end if;
  return new;
end
$fn$;
create trigger approved_official_sneaker_source before insert or update of active,approved on public.official_suppliers
for each row execute function soldkicks_fulfillment_private.guard_source_approval();

create function soldkicks_fulfillment_private.guard_official_source() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
  if new.supplier_id is not null and new.enabled and not exists(select 1 from public.official_suppliers s
    where s.id=new.supplier_id and s.approved and s.active and soldkicks_fulfillment_private.source_is_verified(s.id)) then
    raise exception 'This source has not been verified for SoldKicks.';
  end if;
  return new;
end
$fn$;
create trigger verified_official_sneaker_source before insert or update of supplier_id,enabled on public.official_inventory
for each row execute function soldkicks_fulfillment_private.guard_official_source();

alter table soldkicks_fulfillment_private.listing_suppliers
  add column source_supplier_id uuid references public.official_suppliers(id);

create function soldkicks_fulfillment_private.guard_dropship_source() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
  if not exists (select 1 from public.official_suppliers s where s.id=new.source_supplier_id
    and s.active and s.approved and soldkicks_fulfillment_private.source_is_verified(s.id)) then
    raise exception 'An approved supplier with current verification is required; use in-hand inventory instead.';
  end if;
  return new;
end
$fn$;
create trigger verified_dropship_sneaker_source before insert or update of source_supplier_id
on soldkicks_fulfillment_private.listing_suppliers
for each row execute function soldkicks_fulfillment_private.guard_dropship_source();

create or replace function soldkicks_fulfillment_private.set_supplier(p_listing uuid,p_supplier jsonb) returns void
language plpgsql security invoker set search_path='' as $fn$
declare source_id uuid;
begin
  select supplier_id into source_id from public.official_inventory where listing_id=p_listing;
  if source_id is null then source_id:=nullif(p_supplier->>'source_supplier_id','')::uuid; end if;
  insert into soldkicks_fulfillment_private.listing_suppliers
    (listing_id,source_supplier_id,supplier_name,supplier_url,supplier_sku,supplier_cost_cents)
  values (p_listing,source_id,trim(p_supplier->>'supplier_name'),nullif(trim(p_supplier->>'supplier_url'),''),
    trim(p_supplier->>'supplier_sku'),(p_supplier->>'supplier_cost_cents')::integer);
  update public.sneaker_listings set is_dropship=true,shipping_min_days=(p_supplier->>'shipping_min_days')::smallint,
    shipping_max_days=(p_supplier->>'shipping_max_days')::smallint where id=p_listing;
end
$fn$;

-- Recheck at order creation even if verification expired after publication.
create function soldkicks_fulfillment_private.guard_order_source() returns trigger
language plpgsql security definer set search_path='' as $fn$
begin
  if exists(select 1 from soldkicks_fulfillment_private.listing_suppliers r where r.listing_id=new.listing_id)
    and not exists(select 1 from soldkicks_fulfillment_private.listing_suppliers r
      join public.official_suppliers s on s.id=r.source_supplier_id
      where r.listing_id=new.listing_id and s.active and s.approved
        and soldkicks_fulfillment_private.source_is_verified(s.id)) then
    raise exception 'Supplier verification expired or was revoked; no order was created.';
  end if;
  return new;
end
$fn$;
create trigger soldkicks_confirm_source_on_order before insert on public.orders
for each row execute function soldkicks_fulfillment_private.guard_order_source();

revoke all on function soldkicks_fulfillment_private.guard_source_approval(),
  soldkicks_fulfillment_private.guard_official_source(),
  soldkicks_fulfillment_private.guard_dropship_source(),
  soldkicks_fulfillment_private.guard_order_source() from public,anon,authenticated;

create or replace function public.soldkicks_import_supplier_item(p_user uuid,p_scope text,p_item uuid,p_price integer,p_stock integer)
returns uuid language plpgsql security invoker set search_path='' as $$
declare item public.supplier_catalog_items; supplier public.supplier_catalog_connections; listing uuid; source uuid;
  size_system text:='US'; size_value numeric:=9; data jsonb; fulfillment jsonb;
begin
  if p_scope not in ('official','seller') or p_price not between 500 and 1000000 or p_stock not between 1 and 10000
    or (p_scope='seller' and p_stock<>1) then raise exception 'Invalid price or stock'; end if;
  -- Use the same lock ordering as catalog sync (connection, then variant).
  select connection_id into source from public.supplier_catalog_items where id=p_item;
  select * into supplier from public.supplier_catalog_connections where id=source for share;
  if not found or not ((supplier.owner_id=p_user and supplier.scope=p_scope)
    or (supplier.shared and exists(select 1 from public.official_suppliers s
      where s.id=supplier.official_supplier_id and s.active and s.approved for share))) then raise exception 'Catalog item is not available'; end if;
  if not exists(select 1 from public.official_suppliers s where s.id=supplier.official_supplier_id
    and s.active and s.approved and soldkicks_fulfillment_private.source_is_verified(s.id)) then
    raise exception 'This catalog is not linked to a verified SoldKicks supplier.';
  end if;
  select * into item from public.supplier_catalog_items where id=p_item and connection_id=source for update;
  if not found then raise exception 'Catalog item is not available'; end if;
  select listing_id into listing from public.supplier_catalog_imports where owner_id=p_user and scope=p_scope and item_id=p_item;
  if listing is not null then return listing; end if;
  if item.stock is not null and p_stock>item.stock then raise exception 'Requested quantity exceeds reported supplier stock'; end if;
  if item.category='sneakers' then
    if item.size !~ '^(US|EU) [0-9]{1,2}([.]5)?$' then raise exception 'Expected an explicit US or EU sneaker size'; end if;
    size_system:=split_part(item.size,' ',1);
    size_value:=split_part(item.size,' ',2)::numeric;
    if (size_system='US' and size_value not between 4 and 16) or
      (size_system='EU' and size_value not between 36 and 51) then raise exception 'Invalid sneaker size'; end if;
  end if;
  data:=jsonb_build_object('brand',item.brand,'model_name',item.title,'style_code_sku',item.sku,'us_size',size_value,'size_system',size_system,
    'condition','Deadstock','box_status','Not specified','main_color',null,'description',null,'price_cents',p_price,
    'retail_price_cents',item.retail_cents,'photo_urls',item.photos);
  fulfillment:=jsonb_build_object('source_supplier_id',supplier.official_supplier_id,'supplier_name',supplier.name,'supplier_sku',item.sku,'supplier_cost_cents',item.cost_cents,
    'shipping_min_days',item.shipping_min_days,'shipping_max_days',item.shipping_max_days);
  if p_scope='official' then
    listing:=public.soldkicks_create_official_dropship(p_user,data,
      jsonb_build_object('approved_supplier',supplier.official_supplier_id,'reference',item.source_id,'shipping',item.shipping_cents,
        'fulfillment',0,'units',p_stock,'enabled',true),fulfillment);
  else
    listing:=public.soldkicks_create_dropship_listing(p_user,data,fulfillment);
  end if;
  update public.sneaker_listings set product_category=item.category,
    apparel_size=case when item.category='streetwear' then item.size else null end,retail_price_cents=item.retail_cents where id=listing;
  update soldkicks_fulfillment_private.listing_suppliers set supplier_shipping_cents=item.shipping_cents where listing_id=listing;
  insert into public.supplier_catalog_imports(owner_id,scope,item_id,listing_id) values(p_user,p_scope,p_item,listing);
  return listing;
end $$;


create function public.soldkicks_verified_supplier(p_supplier uuid) returns boolean
language sql stable security definer set search_path='' as $fn$
  select exists(select 1 from public.official_suppliers s where s.id=p_supplier
    and s.active and s.approved and soldkicks_fulfillment_private.source_is_verified(s.id));
$fn$;
revoke all on function public.soldkicks_verified_supplier(uuid) from public,anon,authenticated;
grant execute on function public.soldkicks_verified_supplier(uuid) to service_role;

create or replace function public.soldkicks_save_supplier_catalog(p_connection uuid,p_items jsonb) returns integer
language plpgsql security invoker set search_path='' as $$
declare existing_count integer;
begin
  if not exists(select 1 from public.supplier_catalog_connections c where c.id=p_connection
    and public.soldkicks_verified_supplier(c.official_supplier_id)) then
    raise exception 'Only verified SoldKicks supplier feeds can be synced.';
  end if;
  perform 1 from public.supplier_catalog_connections where id=p_connection for update;
  if not found then raise exception 'Unknown supplier catalog'; end if;
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'Send 1 to 100 product variants per sync';
  end if;
  select count(*) into existing_count from public.supplier_catalog_items where connection_id=p_connection;
  if existing_count+(select count(*) from jsonb_array_elements(p_items) x
      where not exists(select 1 from public.supplier_catalog_items i where i.connection_id=p_connection and i.source_id=x->>'source_id'))>1000 then
    raise exception 'Catalog limit is 1,000 variants per supplier';
  end if;
  insert into public.supplier_catalog_items(connection_id,source_id,title,brand,category,sku,size,photos,cost_cents,retail_cents,
    shipping_cents,shipping_min_days,shipping_max_days,stock)
  select p_connection,source_id,title,brand,category,sku,size,photos,cost_cents,retail_cents,shipping_cents,shipping_min_days,shipping_max_days,stock
  from jsonb_to_recordset(p_items) as parsed(source_id text,title text,brand text,category text,sku text,size text,photos text[],
    cost_cents integer,retail_cents integer,shipping_cents integer,shipping_min_days smallint,shipping_max_days smallint,stock integer)
  on conflict(connection_id,source_id) do update set title=excluded.title,brand=excluded.brand,category=excluded.category,
    sku=excluded.sku,size=excluded.size,photos=excluded.photos,cost_cents=excluded.cost_cents,retail_cents=excluded.retail_cents,
    shipping_cents=excluded.shipping_cents,shipping_min_days=excluded.shipping_min_days,shipping_max_days=excluded.shipping_max_days,
    stock=excluded.stock,updated_at=clock_timestamp();
  return jsonb_array_length(p_items);
end $$;


create function public.soldkicks_verified_supplier_ids() returns table (id uuid,name text)
language sql stable security definer set search_path='' as $fn$
  select s.id,s.name from public.official_suppliers s where s.active and s.approved
    and soldkicks_fulfillment_private.source_is_verified(s.id)
  order by s.name,s.id limit 100;
$fn$;
revoke all on function public.soldkicks_verified_supplier_ids() from public,anon,authenticated;
grant execute on function public.soldkicks_verified_supplier_ids() to service_role;
