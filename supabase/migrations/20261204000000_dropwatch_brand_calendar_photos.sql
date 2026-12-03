-- Additive migration. Existing uploads, release links, orders and alerts are unchanged.
begin;

alter table public.releases
  add column if not exists image_url text
    check (image_url is null or (length(image_url) <= 2048 and image_url like 'https://%'));

-- Historical source backfill belongs on the calendar, not in today's social feed.
alter table public.releases add column if not exists calendar_archive boolean not null default false;

create or replace function public.dropwatch_import_approved(payload jsonb) returns integer
language sql security invoker set search_path = '' as $$
  with changed as (
    insert into public.releases (brand, model_name, style_code_sku, colorway, retail_price_cents,
      release_date, release_at, status, source_url, published, feed_revision, calendar_archive)
    select btrim(r.brand), btrim(r.model_name), upper(btrim(r.style_code_sku)), r.colorway, r.retail_price_cents,
      r.release_date, r.release_at, 'confirmed', r.source_url, true, r.revision, coalesce(r.release_date < (now() at time zone 'America/New_York')::date, false)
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

create or replace function public.dropwatch_social_on_release() returns trigger
language plpgsql security invoker set search_path='' as $$
declare event_kind text;
begin
  if not new.published or (tg_op='INSERT' and new.calendar_archive) then return new; end if;
  if tg_op='INSERT' then event_kind:='published';
  elsif not old.published then event_kind:='published';
  elsif new.featured and not old.featured then event_kind:='featured';
  else return new;
  end if;
  insert into public.dropwatch_social_outbox(release_id,destination_version,kind,dedupe_key)
  select new.id,s.destination_version,event_kind,event_kind
    from public.dropwatch_social_settings s where s.id and s.enabled
  on conflict (release_id,destination_version,dedupe_key) do nothing;
  return new;
end;
$$;
revoke execute on function public.dropwatch_social_on_release() from public,anon,authenticated;

create index if not exists dropwatch_brand_year_idx
  on public.releases (brand_key, release_date, release_at, id) where published;

create table if not exists public.dropwatch_rss_photo_candidates (
  release_id uuid primary key references public.releases(id) on delete cascade,
  brand_key text not null,
  style_key text not null,
  image_url text not null check (length(image_url) <= 2048 and image_url like 'https://%'),
  article_url text not null check (length(article_url) <= 2048 and article_url like 'https://%'),
  publisher text not null check (publisher in ('Sneaker News', 'Nice Kicks', 'Sneaker Bar Detroit', 'Just Fresh Kicks')),
  found_at timestamptz not null default now()
);

alter table public.dropwatch_rss_photo_candidates enable row level security;
revoke all on table public.dropwatch_rss_photo_candidates from public, anon, authenticated;
grant select, insert, update, delete on table public.dropwatch_rss_photo_candidates to service_role;

-- The authenticated admin app calls this with service_role. Bind approval to the exact
-- image and article that the administrator reviewed, even if a sync runs in between.
create or replace function public.dropwatch_review_rss_photo(
  target_id uuid, expected_image text, expected_article text
) returns boolean language sql security invoker set search_path = '' as $$
  with changed as (
    update public.releases as r set image_url = c.image_url
    from public.dropwatch_rss_photo_candidates as c
    where r.id = target_id and c.release_id = r.id
      and c.style_key = r.style_key and c.brand_key = r.brand_key
      and c.image_url = expected_image and c.article_url = expected_article
    returning 1
  )
  select exists (select 1 from changed);
$$;
revoke all on function public.dropwatch_review_rss_photo(uuid, text, text) from public, anon, authenticated;
grant execute on function public.dropwatch_review_rss_photo(uuid, text, text) to service_role;

create or replace function public.dropwatch_clear_reidentified_photo() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if upper(btrim(old.style_code_sku)) is distinct from upper(btrim(new.style_code_sku))
    or lower(btrim(old.brand)) is distinct from lower(btrim(new.brand)) then
    new.image_url := null;
  end if;
  return new;
end;
$$;
revoke all on function public.dropwatch_clear_reidentified_photo() from public, anon, authenticated;
drop trigger if exists dropwatch_clear_reidentified_photo on public.releases;
create trigger dropwatch_clear_reidentified_photo before update of style_code_sku, brand on public.releases
for each row execute function public.dropwatch_clear_reidentified_photo();

notify pgrst, 'reload schema';
commit;
