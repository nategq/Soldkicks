begin;

-- The old adapter was only on an unmerged preview. Preserve the schema and switch its names before rollout.
drop function if exists public.dropwatch_import_kicksdb(jsonb);
alter table public.releases rename column kicksdb_managed to sneakerdb_managed;
alter table public.releases rename column kicksdb_image_url to sneakerdb_image_url;
alter table public.dropwatch_kicksdb_progress rename to dropwatch_sneakerdb_progress;

create table public.dropwatch_sneakerdb_request_budget (
  request_day date primary key, reserved integer not null check (reserved between 1 and 12)
);
alter table public.dropwatch_sneakerdb_request_budget enable row level security;
revoke all on public.dropwatch_sneakerdb_request_budget from public, anon, authenticated;
grant select, insert on public.dropwatch_sneakerdb_request_budget to service_role;

-- Reserve a whole day's maximum upfront, count failed calls too, and never let
-- concurrent cron requests spend twice. Use a rolling 31-day cap, not a calendar reset.
create function public.dropwatch_claim_sneakerdb_run(day_requested date, max_requests integer) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  if day_requested is null or max_requests is null or max_requests not between 12 and 372
     or day_requested <> (now() at time zone 'America/New_York')::date then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531779);
  if exists(select 1 from public.dropwatch_sneakerdb_request_budget where request_day=day_requested)
     or (select coalesce(sum(reserved),0)+12 from public.dropwatch_sneakerdb_request_budget
       where request_day between day_requested-30 and day_requested) > max_requests then return false; end if;
  insert into public.dropwatch_sneakerdb_request_budget(request_day,reserved) values(day_requested,12);
  return true;
end;
$$;
revoke all on function public.dropwatch_claim_sneakerdb_run(date,integer) from public, anon, authenticated;
grant execute on function public.dropwatch_claim_sneakerdb_run(date,integer) to service_role;

create or replace function public.dropwatch_import_sneakerdb(payload jsonb) returns integer
language sql security invoker set search_path = '' as $$
  with chosen as (
    select distinct on (lower(btrim(p.brand)),upper(btrim(p.style_code_sku))) p.*
    from rows from (jsonb_to_recordset(payload) as (brand text, model_name text, style_code_sku text,
      colorway text, release_date date, retail_price_cents integer, source_url text, image_url text)) with ordinality as p
    where p.brand in ('Jordan','Nike','Reebok','adidas','New Balance','ASICS')
      and p.style_code_sku ~ '^[A-Z0-9][A-Z0-9 ._/-]{2,63}$'
      and p.release_date is not null and length(p.model_name) between 1 and 120
      and p.source_url = 'https://thesneakerdatabase.com/sneakers'
    order by lower(btrim(p.brand)),upper(btrim(p.style_code_sku)),p.ordinality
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

create or replace function public.dropwatch_clear_reidentified_photo() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if upper(btrim(old.style_code_sku)) is distinct from upper(btrim(new.style_code_sku))
    or lower(btrim(old.brand)) is distinct from lower(btrim(new.brand)) then
    new.image_url := null;
    new.sneakerdb_image_url := null;
    new.rss_auto_image_url := null;
    new.rss_auto_publisher := null;
    new.sneakerdb_managed := false;
  end if;
  if old.sneakerdb_managed and old.status='rumored' and new.status='confirmed' then
    new.sneakerdb_managed := false;
    new.calendar_archive := coalesce(new.release_date < (now() at time zone 'America/New_York')::date, false);
  end if;
  return new;
end;
$$;
drop trigger if exists dropwatch_clear_reidentified_photo on public.releases;
create trigger dropwatch_clear_reidentified_photo before update of style_code_sku, brand, status on public.releases
for each row execute function public.dropwatch_clear_reidentified_photo();

notify pgrst, 'reload schema';
commit;
