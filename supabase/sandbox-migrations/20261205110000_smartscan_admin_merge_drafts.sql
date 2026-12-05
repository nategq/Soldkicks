-- Additive and Sandbox-only until independently reviewed. No redirect, merge or delete is executed.
begin;
create table if not exists public.smartscan_catalog_merge_drafts (
  id uuid primary key default gen_random_uuid(),
  duplicate_catalog_id uuid not null,
  canonical_catalog_id uuid not null,
  rationale text not null check(char_length(rationale) between 12 and 400),
  identity_snapshot jsonb not null,
  created_at timestamptz not null default now(),
  check(duplicate_catalog_id<>canonical_catalog_id),
  unique(duplicate_catalog_id,canonical_catalog_id)
);
alter table public.smartscan_catalog_merge_drafts enable row level security;
revoke all on table public.smartscan_catalog_merge_drafts from public,anon,authenticated;
grant select on table public.smartscan_catalog_merge_drafts to service_role;

create function public.smartscan_stage_catalog_merge(p_duplicate uuid,p_canonical uuid,p_rationale text)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
  duplicate_row record;
  canonical_row record;
  draft_id uuid;
  note text:=btrim(p_rationale);
begin
  if p_duplicate is null or p_canonical is null or p_duplicate=p_canonical
    or note is null or char_length(note) not between 12 and 400 then return null; end if;
  -- Serialize bounded administrative drafts only; never lock or update the source catalog.
  perform pg_catalog.pg_advisory_xact_lock(22115021);
  select id,brand,model,colorway,style_code,review_status,reference_photo_path,embedding_model,(image_embedding is not null) as indexed
  into duplicate_row from public.sneaker_catalog where id=p_duplicate;
  select id,brand,model,colorway,style_code,review_status,reference_photo_path,embedding_model,(image_embedding is not null) as indexed
  into canonical_row from public.sneaker_catalog where id=p_canonical;
  if duplicate_row.id is null or canonical_row.id is null or canonical_row.review_status<>'approved'
    or lower(btrim(duplicate_row.brand))<>lower(btrim(canonical_row.brand))
    or regexp_replace(upper(duplicate_row.style_code),'[^A-Z0-9]','','g')=''
    or regexp_replace(upper(duplicate_row.style_code),'[^A-Z0-9]','','g')<>
       regexp_replace(upper(canonical_row.style_code),'[^A-Z0-9]','','g') then return null; end if;
  select id into draft_id from public.smartscan_catalog_merge_drafts
    where duplicate_catalog_id=p_duplicate and canonical_catalog_id=p_canonical;
  if found then return draft_id; end if;
  if exists(select 1 from public.smartscan_catalog_merge_drafts
     where duplicate_catalog_id in (p_duplicate,p_canonical) or canonical_catalog_id=p_duplicate) then return null; end if;
  insert into public.smartscan_catalog_merge_drafts(duplicate_catalog_id,canonical_catalog_id,rationale,identity_snapshot)
   values(p_duplicate,p_canonical,note,jsonb_build_object('duplicate',to_jsonb(duplicate_row),'canonical',to_jsonb(canonical_row)))
   returning id into draft_id;
  return draft_id;
end
$function$;
revoke all on function public.smartscan_stage_catalog_merge(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.smartscan_stage_catalog_merge(uuid,uuid,text) to service_role;
create function public.smartscan_sandbox_capacity()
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
revoke all on function public.smartscan_sandbox_capacity() from public,anon,authenticated;
grant execute on function public.smartscan_sandbox_capacity() to service_role;
commit;
