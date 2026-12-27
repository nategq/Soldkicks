-- Phase 11 G2/G8 release candidate. NOT APPLIED by this change.
-- Apply manually to the explicitly selected project only after verifying
-- photo-permission records exist for the first seed batch. Seeding code
-- stays gated off (SMARTSCAN_CATALOG_SEEDING) until then.
-- Permission rule: rights_surfaces must include 'catalog_display' and
-- 'derived_embedding'; DropWatch display approval alone never qualifies.
begin;
set local lock_timeout='5s';

create table if not exists public.smartscan_reference_provenance (
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid not null references public.sneaker_catalog(id) on delete restrict,
  angle_id uuid,
  source_kind text not null check (source_kind in ('dropwatch_release','admin_upload','licensed_manifest')),
  source_release_id uuid,
  source_url text check (char_length(source_url) <= 1000),
  rights_basis text not null check (char_length(btrim(rights_basis)) between 1 and 500),
  rights_surfaces text[] not null check (
    rights_surfaces @> array['catalog_display','derived_embedding']::text[]),
  attribution text check (char_length(attribution) <= 500),
  photo_sha256 text not null check (photo_sha256 ~ '^[0-9a-f]{64}$'),
  embedding_model text not null default 'openai/clip-vit-base-patch32',
  preprocess_version text not null check (preprocess_version in
    ('clip-q8-center-v1','clip-q8-pad-v1','clip-q8-default-v1')),
  reviewer_id uuid not null,
  reviewed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (catalog_id, photo_sha256)
);
create index if not exists smartscan_reference_provenance_catalog_idx
  on public.smartscan_reference_provenance (catalog_id);
alter table public.smartscan_reference_provenance enable row level security;
revoke all on public.smartscan_reference_provenance from public, anon, authenticated;
grant select, insert on public.smartscan_reference_provenance to service_role;

commit;
