-- Dedicated SoldKicks Sandbox only. First apply supabase/smartscan-catalog.sql.
-- Keep this outside the production migrations directory.
begin;
set local lock_timeout='5s';
create schema if not exists extensions;
create extension if not exists vector with schema extensions;
alter table public.sneaker_catalog
  add column if not exists review_status text not null default 'pending' check(review_status in ('pending','approved','rejected')),
  add column if not exists reference_photo_path text check(reference_photo_path ~ '^catalog/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$'),
  add column if not exists image_embedding extensions.vector(512),
  add column if not exists embedding_model text;
grant select,insert,update,delete on public.sneaker_catalog,public.sneaker_catalog_barcode to service_role;

create function public.smartscan_visual_matches(query_embedding extensions.vector,min_similarity double precision)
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
commit;
