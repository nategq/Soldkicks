-- SmartScan audit only: a single read-only aggregate query; returns no IDs, paths,
-- images, vectors, SKUs, guest corrections, or credentials. Run with a catalog
-- operator connection after confirming the exact SoldKicks project in Supabase.
with duplicate_keys as (
  select count(*) filter (where rows_per_key > 1) as case_conflicts
  from (
    select count(*) as rows_per_key
    from public.sneaker_catalog
    group by lower(trim(style_code))
  ) keyed
), potential_aliases as (
  -- For a human review only: never merge exact SKUs based on punctuation.
  select count(*) filter (where rows_per_key > 1) as punctuation_conflicts
  from (
    select count(*) as rows_per_key
    from public.sneaker_catalog
    group by regexp_replace(upper(trim(style_code)), '[^A-Z0-9]', '', 'g')
  ) keyed
), refs as (
  select
    count(*) as total_catalog,
    count(*) filter (where c.review_status = 'approved') as approved_identity,
    count(*) filter (where c.review_status = 'pending') as pending_identity,
    count(*) filter (where c.review_status = 'approved' and c.reference_photo_path is not null) as approved_photo_paths,
    count(*) filter (where c.reference_photo_path is not null and f.id is null) as missing_reference_objects,
    count(*) filter (where c.review_status = 'approved' and c.image_embedding is not null and c.embedding_model = 'openai/clip-vit-base-patch32') as approved_compatible_vectors,
    count(*) filter (where c.review_status = 'approved' and c.image_embedding is not null and c.embedding_model = 'openai/clip-vit-base-patch32' and f.id is not null) as approved_catalog_visual_ready,
    count(*) filter (where c.image_embedding is not null and c.embedding_model is distinct from 'openai/clip-vit-base-patch32') as incompatible_vectors
  from public.sneaker_catalog c
  left join storage.objects f on f.bucket_id = 'sneaker-photos' and f.name = c.reference_photo_path
), rpc as (
  select
    count(*) as visual_overloads,
    count(*) filter (where has_function_privilege('anon', p.oid, 'execute')) as anon_executable,
    count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute')) as authenticated_executable,
    count(*) filter (where has_function_privilege('service_role', p.oid, 'execute')) as server_executable
  from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
  where ns.nspname = 'public' and p.proname = 'smartscan_visual_matches'
)
select refs.*, duplicate_keys.*, potential_aliases.*, rpc.*,
  (select count(*) from public.sneaker_catalog_barcode) as mapped_barcodes,
  not has_table_privilege('anon','public.sneaker_catalog','select') as raw_catalog_anonymous_select_denied,
  not has_table_privilege('authenticated','public.sneaker_catalog','select') as raw_catalog_authenticated_select_denied,
  not has_table_privilege('anon','public.sneaker_catalog','insert,update,delete') as raw_catalog_anonymous_write_denied,
  not has_table_privilege('authenticated','public.sneaker_catalog','insert,update,delete') as raw_catalog_authenticated_write_denied
from refs cross join duplicate_keys cross join potential_aliases cross join rpc;
