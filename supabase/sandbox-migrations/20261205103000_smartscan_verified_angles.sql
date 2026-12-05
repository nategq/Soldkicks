-- Additive in SoldKicks Sandbox only. No changes to existing catalog rows.
begin;
set local lock_timeout='5s';
create table public.smartscan_verified_angles(
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid not null references public.sneaker_catalog(id),
  viewpoint text not null check(viewpoint in ('lateral','medial','front','heel','top','other')),
  reference_photo_path text not null unique
    check(reference_photo_path ~ '^catalog/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$'),
  image_embedding extensions.vector(512) not null,
  embedding_model text not null default 'openai/clip-vit-base-patch32'
    check(embedding_model='openai/clip-vit-base-patch32'),
  provenance text not null check(length(trim(provenance)) between 10 and 600),
  approved boolean not null default false,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  check(not approved or approved_at is not null)
);
alter table public.smartscan_verified_angles enable row level security;
revoke all on public.smartscan_verified_angles from public,anon,authenticated;
grant select,insert,update on public.smartscan_verified_angles to service_role;
create index smartscan_verified_angles_catalog_idx on public.smartscan_verified_angles(catalog_id);
create index smartscan_verified_angles_cosine_idx on public.smartscan_verified_angles
  using hnsw (image_embedding extensions.vector_cosine_ops) where approved;

create function public.smartscan_visual_reference_matches(query_embedding extensions.vector,min_similarity double precision)
returns table(catalog_id uuid, similarity double precision, reference_photo_path text)
language sql stable security invoker set search_path='' as $$
  with angles as materialized (
    select a.catalog_id,1-(a.image_embedding operator(extensions.<=>) query_embedding) as score,a.reference_photo_path
    from public.smartscan_verified_angles a
    join public.sneaker_catalog c on c.id=a.catalog_id and c.review_status='approved'
    where a.approved and min_similarity between 0.55 and 1 and extensions.vector_dims(query_embedding)=512
    order by a.image_embedding operator(extensions.<=>) query_embedding limit 40
  ), legacy as materialized (
    select c.id as catalog_id,1-(c.image_embedding operator(extensions.<=>) query_embedding) as score,c.reference_photo_path
    from public.sneaker_catalog c
    where c.review_status='approved' and c.image_embedding is not null
      and c.embedding_model='openai/clip-vit-base-patch32'
      and min_similarity between 0.55 and 1 and extensions.vector_dims(query_embedding)=512
    order by c.image_embedding operator(extensions.<=>) query_embedding limit 15
  ), all_matches as (
    select * from angles union all select * from legacy
  ), best_for_identity as (
    select distinct on (m.catalog_id) m.catalog_id,m.score,m.reference_photo_path from all_matches m
    where m.score>=min_similarity and m.score<=1.000001
    order by m.catalog_id,m.score desc,m.reference_photo_path asc nulls last
  )
  select b.catalog_id,b.score,b.reference_photo_path from best_for_identity b order by b.score desc,b.catalog_id limit 12;
$$;
revoke all on function public.smartscan_visual_reference_matches(extensions.vector,double precision) from public,anon,authenticated;
grant execute on function public.smartscan_visual_reference_matches(extensions.vector,double precision) to service_role;
commit;
