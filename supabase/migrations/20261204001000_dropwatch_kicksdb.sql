begin;

alter table public.releases
  add column if not exists kicksdb_managed boolean not null default false,
  add column if not exists kicksdb_image_url text,
  add column if not exists rss_auto_image_url text,
  add column if not exists rss_auto_publisher text;

create table if not exists public.dropwatch_kicksdb_progress (
  key text primary key, run_date date,
  year integer not null default 0,
  month integer not null default 1 check (month between 1 and 12),
  page integer not null default 1 check (page between 1 and 10)
);
alter table public.dropwatch_kicksdb_progress enable row level security;
revoke all on public.dropwatch_kicksdb_progress from public, anon, authenticated;
grant select, insert, update on public.dropwatch_kicksdb_progress to service_role;
insert into public.dropwatch_kicksdb_progress(key) values ('run') on conflict do nothing;

create or replace function public.dropwatch_import_kicksdb(payload jsonb) returns integer
language sql security invoker set search_path = '' as $$
  with chosen as (
    select distinct on (lower(btrim(p.brand)),upper(btrim(p.style_code_sku))) p.*
    from rows from (jsonb_to_recordset(payload) as (brand text, model_name text, style_code_sku text,
      colorway text, release_date date, retail_price_cents integer, source_url text, image_url text)) with ordinality as p
    where p.brand in ('Jordan','Nike','Reebok','adidas','New Balance','ASICS')
      and p.style_code_sku ~ '^[A-Z0-9][A-Z0-9 ._/-]{2,63}$'
      and p.release_date is not null and length(p.model_name) between 1 and 120
      and p.source_url ~ '^https://www[.]goat[.]com/sneakers/[a-z0-9-]+$'
    order by lower(btrim(p.brand)),upper(btrim(p.style_code_sku)),p.ordinality
  ), changed as (
    insert into public.releases as r
      (brand,model_name,style_code_sku,colorway,release_date,retail_price_cents,source_url,
       status,published,calendar_archive,kicksdb_managed,kicksdb_image_url)
    select brand,model_name,style_code_sku,colorway,release_date,retail_price_cents,source_url,
      'rumored',true,true,true,image_url
    from chosen
    on conflict (brand_key,style_key) do update set
      release_date=case when r.kicksdb_managed and r.status='rumored' then excluded.release_date else r.release_date end,
      retail_price_cents=coalesce(case when r.kicksdb_managed and r.status='rumored' then excluded.retail_price_cents end,
        r.retail_price_cents,excluded.retail_price_cents),
      kicksdb_image_url=coalesce(excluded.kicksdb_image_url,r.kicksdb_image_url)
    where (r.kicksdb_managed and r.status='rumored' and (r.release_date is distinct from excluded.release_date
        or (excluded.retail_price_cents is not null and r.retail_price_cents is distinct from excluded.retail_price_cents)))
      or (r.retail_price_cents is null and excluded.retail_price_cents is not null)
      or (excluded.kicksdb_image_url is not null and r.kicksdb_image_url is distinct from excluded.kicksdb_image_url)
    returning 1
  ) select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_import_kicksdb(jsonb) from public, anon, authenticated;
grant execute on function public.dropwatch_import_kicksdb(jsonb) to service_role;

create or replace function public.dropwatch_clear_reidentified_photo() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if upper(btrim(old.style_code_sku)) is distinct from upper(btrim(new.style_code_sku))
    or lower(btrim(old.brand)) is distinct from lower(btrim(new.brand)) then
    new.image_url := null;
    new.kicksdb_image_url := null;
    new.rss_auto_image_url := null;
    new.rss_auto_publisher := null;
    new.kicksdb_managed := false;
  end if;
  if old.kicksdb_managed and old.status='rumored' and new.status='confirmed' then
    new.kicksdb_managed := false;
    new.calendar_archive := coalesce(new.release_date < (now() at time zone 'America/New_York')::date, false);
  end if;
  return new;
end;
$$;
drop trigger if exists dropwatch_clear_reidentified_photo on public.releases;
create trigger dropwatch_clear_reidentified_photo before update of style_code_sku, brand, status on public.releases
for each row execute function public.dropwatch_clear_reidentified_photo();

create or replace function public.dropwatch_auto_rss_photos(ids uuid[], permitted text[]) returns integer
language sql security invoker set search_path = '' as $$
  with changed as (
    update public.releases as r
    set rss_auto_image_url=c.image_url, rss_auto_publisher=c.publisher
    from public.dropwatch_rss_photo_candidates as c
    where r.id=c.release_id and c.release_id=any(ids) and c.publisher=any(permitted)
      and c.style_key=r.style_key and c.brand_key=r.brand_key and r.published
      and (r.rss_auto_image_url,r.rss_auto_publisher) is distinct from (c.image_url,c.publisher)
    returning 1
  ) select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_auto_rss_photos(uuid[],text[]) from public, anon, authenticated;
grant execute on function public.dropwatch_auto_rss_photos(uuid[],text[]) to service_role;

notify pgrst, 'reload schema';
commit;
