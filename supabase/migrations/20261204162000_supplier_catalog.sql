begin;

alter table public.sneaker_listings
  add column if not exists retail_price_cents integer check (retail_price_cents between 0 and 1000000),
  add column product_category text not null default 'sneakers',
  add column apparel_size text,
  add constraint soldkicks_catalog_listing_category check (
    (product_category='sneakers' and apparel_size is null)
    or (product_category='streetwear' and listing_type='buy_now' and is_dropship and apparel_size is not null
      and char_length(trim(apparel_size)) between 1 and 32 and apparel_size !~ '[[:cntrl:]]')
  );
-- Category/size is an importer-managed attribute; users cannot bypass the apparel constraints.
create function public.soldkicks_guard_catalog_category() returns trigger
language plpgsql set search_path='' as $$
begin
  if current_user in ('anon','authenticated') and (
    (tg_op='INSERT' and (new.product_category<>'sneakers' or new.apparel_size is not null))
    or (tg_op='UPDATE' and (new.product_category,new.apparel_size) is distinct from (old.product_category,old.apparel_size))) then
    raise exception using errcode='42501',message='Use the Supplier Hub to import streetwear.';
  end if;
  return new;
end $$;
create trigger soldkicks_guard_catalog_category before insert or update on public.sneaker_listings
for each row execute function public.soldkicks_guard_catalog_category();

create table public.supplier_catalog_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  scope text not null check (scope in ('official','seller')),
  provider text not null check (provider in ('csv','webhook','printful','cj')),
  name text not null check (char_length(trim(name)) between 1 and 120 and name !~ '[[:cntrl:]]'),
  shared boolean not null default false,
  official_supplier_id uuid references public.official_suppliers(id),
  feed_token_hash text unique check(feed_token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  unique(owner_id,scope,provider,name),
  check(not shared or (scope='official' and official_supplier_id is not null)),
  check(feed_token_hash is null or provider='webhook')
);
create table public.supplier_catalog_items (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.supplier_catalog_connections(id) on delete cascade,
  source_id text not null check(char_length(source_id) between 1 and 100),
  title text not null check(char_length(title) between 1 and 100),
  brand text not null check(char_length(brand) between 1 and 64),
  category text not null check(category in ('sneakers','streetwear')),
  sku text not null check(sku ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$'),
  size text not null check(char_length(size) between 1 and 32 and size !~ '[[:cntrl:]]'),
  photos text[] not null check(cardinality(photos) between 1 and 8 and array_position(photos,null) is null),
  cost_cents integer not null check(cost_cents between 1 and 1000000),
  retail_cents integer not null check(retail_cents between 500 and 1000000),
  shipping_cents integer not null check(shipping_cents between 0 and 1000000),
  shipping_min_days smallint not null check(shipping_min_days between 1 and 30),
  shipping_max_days smallint not null check(shipping_max_days between shipping_min_days and 30),
  stock integer check(stock is null or stock between 0 and 10000),
  updated_at timestamptz not null default now(),
  unique(connection_id,source_id)
);
create table public.supplier_catalog_imports (
  owner_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  scope text not null check(scope in ('official','seller')),
  item_id uuid not null references public.supplier_catalog_items(id),
  listing_id uuid unique not null references public.sneaker_listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(owner_id,scope,item_id)
);
alter table public.supplier_catalog_connections enable row level security;
alter table public.supplier_catalog_items enable row level security;
alter table public.supplier_catalog_imports enable row level security;
revoke all on public.supplier_catalog_connections,public.supplier_catalog_items,public.supplier_catalog_imports from public,anon,authenticated;
grant select,insert,update,delete on public.supplier_catalog_connections,public.supplier_catalog_items,public.supplier_catalog_imports to service_role;

alter table soldkicks_fulfillment_private.listing_suppliers
  add column supplier_shipping_cents integer not null default 0 check(supplier_shipping_cents between 0 and 1000000);
alter table soldkicks_fulfillment_private.order_suppliers
  add column supplier_shipping_cents integer not null default 0 check(supplier_shipping_cents between 0 and 1000000);

create or replace function soldkicks_fulfillment_private.snapshot_order() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.is_dropship then
    insert into soldkicks_fulfillment_private.order_suppliers
      (order_id,supplier_name,supplier_url,supplier_sku,supplier_cost_cents,supplier_shipping_cents,shipping_min_days,shipping_max_days)
    select new.id,s.supplier_name,s.supplier_url,s.supplier_sku,s.supplier_cost_cents,s.supplier_shipping_cents,l.shipping_min_days,l.shipping_max_days
    from soldkicks_fulfillment_private.listing_suppliers s join public.sneaker_listings l on l.id=s.listing_id
    where s.listing_id=new.listing_id;
    if not found then raise exception 'Supplier details are unavailable'; end if;
  end if;
  return new;
end $$;

create function public.soldkicks_save_supplier_catalog(p_connection uuid,p_items jsonb) returns integer
language plpgsql security invoker set search_path='' as $$
declare existing_count integer;
begin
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

create function public.soldkicks_import_supplier_item(p_user uuid,p_scope text,p_item uuid,p_price integer,p_stock integer)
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
  fulfillment:=jsonb_build_object('supplier_name',supplier.name,'supplier_sku',item.sku,'supplier_cost_cents',item.cost_cents,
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

revoke all on function public.soldkicks_save_supplier_catalog(uuid,jsonb),public.soldkicks_import_supplier_item(uuid,text,uuid,integer,integer)
  from public,anon,authenticated;
grant execute on function public.soldkicks_save_supplier_catalog(uuid,jsonb),public.soldkicks_import_supplier_item(uuid,text,uuid,integer,integer)
  to service_role;
commit;
