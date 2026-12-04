begin;

alter table public.releases add column if not exists stockx_image_url text;

create table public.dropwatch_stockx_requests (
  request_day date not null,
  slot integer not null check (slot between 1 and 2),
  sequence_number integer not null unique,
  primary key (request_day,slot)
);
create table public.dropwatch_stockx_catalog (
  brand_key text not null,
  style_key text not null,
  model_key text not null,
  product jsonb not null,
  last_seen timestamptz not null default now(),
  primary key (brand_key,style_key)
);
alter table public.dropwatch_stockx_requests enable row level security;
alter table public.dropwatch_stockx_catalog enable row level security;
revoke all on public.dropwatch_stockx_requests,public.dropwatch_stockx_catalog from public,anon,authenticated;
grant select,insert on public.dropwatch_stockx_requests to service_role;
grant select,insert,update,delete on public.dropwatch_stockx_catalog to service_role;

create function public.dropwatch_claim_stockx_calls(day_requested date, max_requests integer) returns setof integer
language plpgsql security invoker set search_path='' as $$
declare spent integer; prior integer; slots integer; i integer; current_sequence integer;
begin
  if day_requested is null or day_requested<>(now() at time zone 'America/New_York')::date
    or max_requests is null or max_requests not between 1 and 40 then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531780);
  select count(*) into spent from public.dropwatch_stockx_requests where request_day between day_requested-30 and day_requested;
  select count(*) into prior from public.dropwatch_stockx_requests where request_day=day_requested;
  if prior>0 then return; end if;
  slots:=least(max_requests-spent,case when (extract(day from day_requested)::integer-1)%4=0 then 2 else 1 end);
  if slots<1 then return; end if;
  select coalesce(max(sequence_number),0) into current_sequence from public.dropwatch_stockx_requests;
  for i in 1..slots loop
    insert into public.dropwatch_stockx_requests values(day_requested,i,current_sequence+i);
    return next current_sequence+i;
  end loop;
end;
$$;
revoke all on function public.dropwatch_claim_stockx_calls(date,integer) from public,anon,authenticated;
grant execute on function public.dropwatch_claim_stockx_calls(date,integer) to service_role;

-- Join one unambiguous brand + canonical SKU; never merge distinct SKUs just because
-- the shoes share a model name. The normalized name is retained for audit/search.
create function public.dropwatch_enrich_stockx() returns integer
language sql security invoker set search_path='' as $$
  with candidates as (
    select r.id,c.product,count(*) over(partition by c.brand_key,c.style_key) as matches
    from public.releases r join public.dropwatch_stockx_catalog c
      on c.brand_key=r.brand_key and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
  ), changed as (
    update public.releases as r set
      stockx_image_url=coalesce(c.product->>'image_url',r.stockx_image_url),
      retail_price_cents=coalesce(r.retail_price_cents,(c.product->>'retail_price_cents')::integer)
    from candidates c where c.matches=1 and r.id=c.id
      and ((c.product->>'image_url' is not null and r.stockx_image_url is distinct from c.product->>'image_url')
           or (r.retail_price_cents is null and c.product->>'retail_price_cents' is not null))
    returning 1
  ) select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_enrich_stockx() from public,anon,authenticated;
grant execute on function public.dropwatch_enrich_stockx() to service_role;

create or replace function public.dropwatch_clear_reidentified_photo() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if upper(btrim(old.style_code_sku)) is distinct from upper(btrim(new.style_code_sku))
    or lower(btrim(old.brand)) is distinct from lower(btrim(new.brand)) then
    new.image_url:=null; new.sneakerdb_image_url:=null; new.stockx_image_url:=null;
    new.rss_auto_image_url:=null; new.rss_auto_publisher:=null; new.sneakerdb_managed:=false;
  end if;
  if old.sneakerdb_managed and old.status='rumored' and new.status='confirmed' then
    new.sneakerdb_managed:=false;
    new.calendar_archive:=coalesce(new.release_date < (now() at time zone 'America/New_York')::date,false);
  end if;
  return new;
end;
$$;
create index dropwatch_normalized_release_sku_idx
  on public.releases(brand_key,(regexp_replace(style_key,'[^A-Z0-9]','','g')));

create or replace function public.dropwatch_import_sneakerdb(payload jsonb) returns integer
language sql security invoker set search_path = '' as $$
  with chosen as (
    select distinct on (lower(btrim(p.brand)),regexp_replace(upper(btrim(p.style_code_sku)),'[^A-Z0-9]','','g'))
      p.brand,p.model_name,coalesce(existing.style_code_sku,p.style_code_sku) as style_code_sku,
      p.colorway,p.release_date,p.retail_price_cents,p.source_url,p.image_url
    from rows from (jsonb_to_recordset(payload) as (brand text, model_name text, style_code_sku text,
      colorway text, release_date date, retail_price_cents integer, source_url text, image_url text)) with ordinality as p
    cross join lateral (
      select count(*) as matches,min(r.style_code_sku) as style_code_sku from public.releases r
      where r.brand_key=lower(btrim(p.brand)) and regexp_replace(r.style_key,'[^A-Z0-9]','','g')=regexp_replace(upper(btrim(p.style_code_sku)),'[^A-Z0-9]','','g')
    ) existing
    where existing.matches<=1 and length(regexp_replace(upper(btrim(p.style_code_sku)),'[^A-Z0-9]','','g'))>=3 and p.brand in ('Jordan','Nike','Reebok','adidas','New Balance','ASICS')
      and p.style_code_sku ~ '^[A-Z0-9][A-Z0-9 ._/-]{2,63}$'
      and p.release_date is not null and length(p.model_name) between 1 and 120
      and p.source_url = 'https://thesneakerdatabase.com/sneakers'
    order by lower(btrim(p.brand)),regexp_replace(upper(btrim(p.style_code_sku)),'[^A-Z0-9]','','g'),p.ordinality
  ), changed as (
    insert into public.releases as r
      (brand,model_name,style_code_sku,colorway,release_date,retail_price_cents,source_url,
       status,published,calendar_archive,sneakerdb_managed,sneakerdb_image_url)
    select brand,model_name,style_code_sku,colorway,release_date,retail_price_cents,source_url,
      'rumored',true,true,true,image_url
    from chosen
    on conflict (brand_key,style_key) do update set
      release_date=case when r.sneakerdb_managed and r.status='rumored' then excluded.release_date else r.release_date end,
      retail_price_cents=coalesce(case when r.sneakerdb_managed and r.status='rumored' then excluded.retail_price_cents end,
        r.retail_price_cents,excluded.retail_price_cents),
      sneakerdb_image_url=coalesce(excluded.sneakerdb_image_url,r.sneakerdb_image_url)
    where (r.sneakerdb_managed and r.status='rumored' and (r.release_date is distinct from excluded.release_date
        or (excluded.retail_price_cents is not null and r.retail_price_cents is distinct from excluded.retail_price_cents)))
      or (r.retail_price_cents is null and excluded.retail_price_cents is not null)
      or (excluded.sneakerdb_image_url is not null and r.sneakerdb_image_url is distinct from excluded.sneakerdb_image_url)
    returning 1
  ) select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_import_sneakerdb(jsonb) from public, anon, authenticated;
grant execute on function public.dropwatch_import_sneakerdb(jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
