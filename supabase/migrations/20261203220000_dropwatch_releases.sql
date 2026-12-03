-- DropWatch extends the existing release calendar; no changes to marketplace orders.
alter table public.releases
  add column colorway text,
  add column retail_price_cents integer check (retail_price_cents between 0 and 10000000),
  add column image_path text,
  add column release_at timestamptz,
  add column status text not null default 'rumored' check (status in ('confirmed','rumored')),
  add column featured boolean not null default false,
  add column published boolean not null default false,
  add column release_changed_at timestamptz,
  add column updated_at timestamptz not null default now(),
  add column feed_revision integer not null default 0 check (feed_revision >= 0),
  add column style_key text generated always as (upper(btrim(style_code_sku))) stored,
  add column brand_key text generated always as (lower(btrim(brand))) stored,
  add constraint dropwatch_release_identity unique (brand_key, style_key),
  add constraint dropwatch_release_keys check (btrim(brand) <> '' and btrim(style_code_sku) <> ''),
  add constraint dropwatch_official_source check (status <> 'confirmed' or (source_url is not null and source_url like 'https://%')),
  add constraint dropwatch_release_time check (release_at is null or
    (release_at at time zone 'America/New_York')::date = release_date);
create index dropwatch_published_calendar_idx on public.releases (release_date, release_at) where published;
alter table public.releases enable row level security;
drop policy if exists releases_read on public.releases;
create policy dropwatch_published_read on public.releases for select to anon, authenticated using (published);
revoke insert,update,delete,truncate,references,trigger on public.releases from public, anon, authenticated;
grant select on public.releases to anon, authenticated;
grant select,insert,update on public.releases to service_role;

create function public.dropwatch_stamp_release() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.updated_at := now();
  if old.release_date is distinct from new.release_date or old.release_at is distinct from new.release_at then
    new.release_changed_at := now();
  else
    new.release_changed_at := old.release_changed_at;
  end if;
  return new;
end;
$$;
revoke all on function public.dropwatch_stamp_release() from public, anon, authenticated;
create trigger dropwatch_stamp_release before update on public.releases
for each row execute function public.dropwatch_stamp_release();

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('dropwatch-images','dropwatch-images',true,2097152,array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
-- Restrictive policies also protect this bucket against any pre-existing permissive global rules.
create policy dropwatch_storage_no_client_insert on storage.objects as restrictive for insert
  to anon, authenticated with check (bucket_id <> 'dropwatch-images');
create policy dropwatch_storage_no_client_update on storage.objects as restrictive for update
  to anon, authenticated using (bucket_id <> 'dropwatch-images') with check (bucket_id <> 'dropwatch-images');
create policy dropwatch_storage_no_client_delete on storage.objects as restrictive for delete
  to anon, authenticated using (bucket_id <> 'dropwatch-images');

-- Approved feed records are applied atomically. Increasing revisions prevent replays from
-- undoing later admin edits. Updates preserve locally managed publishing, priority and imagery.
create function public.dropwatch_import_approved(payload jsonb) returns integer
language sql security invoker set search_path = '' as $$
  with changed as (
    insert into public.releases (brand, model_name, style_code_sku, colorway, retail_price_cents,
      release_date, release_at, status, source_url, published, feed_revision)
    select btrim(r.brand), btrim(r.model_name), upper(btrim(r.style_code_sku)), r.colorway, r.retail_price_cents,
      r.release_date, r.release_at, 'confirmed', r.source_url, true, r.revision
    from jsonb_to_recordset(payload) as r(brand text, model_name text, style_code_sku text,
      colorway text, retail_price_cents integer, release_date date, release_at timestamptz, source_url text, revision integer)
    where r.revision > 0 and nullif(btrim(r.model_name), '') is not null
    on conflict (brand_key, style_key) do update set
      model_name=excluded.model_name, colorway=excluded.colorway, retail_price_cents=excluded.retail_price_cents,
      release_date=excluded.release_date, release_at=excluded.release_at, status=excluded.status,
      source_url=excluded.source_url, feed_revision=excluded.feed_revision
    where public.releases.feed_revision < excluded.feed_revision
    returning 1
  )
  select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_import_approved(jsonb) from public, anon, authenticated;
grant execute on function public.dropwatch_import_approved(jsonb) to service_role;
