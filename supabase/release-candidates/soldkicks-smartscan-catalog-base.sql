-- Phase 11 G1 release candidate: reproducible SmartScan catalog base schema.
-- NOT APPLIED by this change and deliberately kept out of supabase/migrations
-- so publishing code cannot auto-apply it. Apply manually to the explicitly
-- selected project, then re-run scripts/smartscan-production-readonly-audit.sql
-- and compare counts/grants before enabling any seeding gate.
-- Idempotent: safe to re-run. Preflight raises instead of silently replacing
-- a divergent existing definition.
begin;
set local lock_timeout='5s';
create schema if not exists extensions;
create extension if not exists vector with schema extensions;

-- Preflight: refuse to proceed if existing objects diverge from this spec.
do $preflight$
declare
  col record;
  fn text;
begin
  select data_type, udt_name into col from information_schema.columns
   where table_schema='public' and table_name='sneaker_catalog' and column_name='image_embedding';
  if found and col.udt_name <> 'vector' then
    raise exception 'sneaker_catalog.image_embedding exists with unexpected type %; reconcile manually', col.udt_name;
  end if;
  select pg_get_functiondef(p.oid) into fn from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname='smartscan_visual_matches' limit 1;
  if fn is not null and fn not like '%clip-vit-base-patch32%' then
    raise exception 'existing smartscan_visual_matches does not pin the CLIP model; reconcile manually';
  end if;
  if fn is not null and fn like '%DEFAULT%' and fn not like '%DEFAULT 0.90%' then
    raise exception 'existing smartscan_visual_matches has a divergent min_similarity default; reconcile manually';
  end if;
end
$preflight$;

create table if not exists public.sneaker_catalog (
  id uuid primary key default gen_random_uuid(),
  brand text not null check (char_length(btrim(brand)) between 1 and 64),
  model text not null check (char_length(btrim(model)) between 1 and 100),
  colorway text check (char_length(colorway) <= 150),
  style_code text not null check (style_code ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$'),
  retail_price_cents integer check (retail_price_cents between 1 and 1000000),
  description text check (char_length(description) <= 1800)
);
create unique index if not exists sneaker_catalog_style_code_unique
  on public.sneaker_catalog (lower(style_code));

create table if not exists public.sneaker_catalog_barcode (
  barcode text primary key check (octet_length(barcode) between 1 and 2048),
  catalog_id uuid not null references public.sneaker_catalog(id) on delete cascade
);
create index if not exists sneaker_catalog_barcode_catalog_id
  on public.sneaker_catalog_barcode (catalog_id);

alter table public.sneaker_catalog
  add column if not exists review_status text not null default 'pending',
  add column if not exists reference_photo_path text,
  add column if not exists image_embedding extensions.vector(512),
  add column if not exists embedding_model text,
  add column if not exists verified_by_admin boolean not null default false,
  add column if not exists crowd_identity_key text,
  add column if not exists preprocess_version text,
  add column if not exists photo_sha256 text;

do $checks$
begin
  if not exists (select 1 from pg_constraint where conname='sneaker_catalog_review_status_check') then
    alter table public.sneaker_catalog add constraint sneaker_catalog_review_status_check
      check (review_status in ('pending','approved','rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname='sneaker_catalog_reference_photo_path_check') then
    alter table public.sneaker_catalog add constraint sneaker_catalog_reference_photo_path_check
      check (reference_photo_path is null or reference_photo_path ~ '^catalog/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$');
  end if;
  if not exists (select 1 from pg_constraint where conname='sneaker_catalog_preprocess_version_check') then
    alter table public.sneaker_catalog add constraint sneaker_catalog_preprocess_version_check
      check (preprocess_version is null or preprocess_version in
        ('clip-q8-center-v1','clip-q8-pad-v1','clip-q8-default-v1'));
  end if;
  if not exists (select 1 from pg_constraint where conname='sneaker_catalog_photo_sha256_check') then
    alter table public.sneaker_catalog add constraint sneaker_catalog_photo_sha256_check
      check (photo_sha256 is null or photo_sha256 ~ '^[0-9a-f]{64}$');
  end if;
end
$checks$;

create index if not exists sneaker_catalog_embedding_hnsw
  on public.sneaker_catalog using hnsw (image_embedding extensions.vector_cosine_ops)
  where review_status='approved' and image_embedding is not null;

create or replace function public.smartscan_visual_matches(query_embedding extensions.vector,min_similarity double precision default 0.90)
returns table(catalog_id uuid,similarity double precision)
language sql stable security invoker set search_path='' as $$
  select item.id, 1-(item.image_embedding operator(extensions.<=>) query_embedding)
  from public.sneaker_catalog item
  where item.review_status='approved' and item.image_embedding is not null
    and item.embedding_model='openai/clip-vit-base-patch32'
    and extensions.vector_dims(query_embedding)=512
    and min_similarity between 0.85 and 1
    and 1-(item.image_embedding operator(extensions.<=>) query_embedding)>=min_similarity
  order by item.image_embedding operator(extensions.<=>) query_embedding,item.id
  limit 5
$$;
revoke execute on function public.smartscan_visual_matches(extensions.vector,double precision) from public,anon,authenticated;
grant execute on function public.smartscan_visual_matches(extensions.vector,double precision) to service_role;

-- Production twin of smartscan_sandbox_capacity (admin catalog page calls
-- this name outside the sandbox; it was previously defined nowhere in repo).
create or replace function public.smartscan_capacity()
returns jsonb language sql stable security definer set search_path=''
as $capacity$
 select jsonb_build_object(
  'database_bytes',pg_database_size(current_database()),
  'storage_bytes',coalesce((select sum((metadata->>'size')::bigint) from storage.objects
    where (metadata->>'size') ~ '^[0-9]{1,15}$'),0),
  'total',count(*),
  'approved',count(*) filter(where review_status='approved'),
  'pending',count(*) filter(where review_status='pending'))
 from public.sneaker_catalog
$capacity$;
revoke all on function public.smartscan_capacity() from public,anon,authenticated;
grant execute on function public.smartscan_capacity() to service_role;

alter table public.sneaker_catalog enable row level security;
alter table public.sneaker_catalog_barcode enable row level security;
revoke all on public.sneaker_catalog, public.sneaker_catalog_barcode
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.sneaker_catalog, public.sneaker_catalog_barcode to service_role;

commit;
