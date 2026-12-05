-- One reversible lookup alias per verified duplicate. Original rows, media and
-- evidence remain intact. Use only after separately reviewing a merge proposal.
begin;
create table public.smartscan_catalog_aliases(
  duplicate_catalog_id uuid primary key references public.sneaker_catalog(id),
  canonical_catalog_id uuid not null references public.sneaker_catalog(id),
  proposal_id uuid not null unique references public.smartscan_catalog_merge_drafts(id),
  enabled boolean not null default true,
  approved_at timestamptz not null default now(),
  check(duplicate_catalog_id<>canonical_catalog_id)
);
alter table public.smartscan_catalog_aliases enable row level security;
revoke all on public.smartscan_catalog_aliases from public,anon,authenticated,service_role;
grant select on public.smartscan_catalog_aliases to service_role;
create function public.smartscan_apply_catalog_alias(p_proposal uuid,p_enabled boolean)
returns boolean language plpgsql security definer set search_path=''
as $alias$
declare item public.smartscan_catalog_merge_drafts;
begin
  perform pg_catalog.pg_advisory_xact_lock(22115021);
  select * into item from public.smartscan_catalog_merge_drafts where id=p_proposal;
  if not found or p_enabled is null then return false; end if;
  if not p_enabled then
    update public.smartscan_catalog_aliases set enabled=false where proposal_id=item.id;
    return found;
  end if;
  -- Recheck the real records as they exist now, not the saved draft snapshot.
  if public.smartscan_stage_catalog_merge(item.duplicate_catalog_id,item.canonical_catalog_id,item.rationale) is distinct from item.id then
    return false;
  end if;
  if exists(select 1 from public.smartscan_catalog_aliases where enabled and
    (duplicate_catalog_id=item.canonical_catalog_id or canonical_catalog_id=item.duplicate_catalog_id)) then return false; end if;
  insert into public.smartscan_catalog_aliases(duplicate_catalog_id,canonical_catalog_id,proposal_id)
   values(item.duplicate_catalog_id,item.canonical_catalog_id,item.id)
   on conflict(duplicate_catalog_id) do update set enabled=true,approved_at=now()
   where public.smartscan_catalog_aliases.proposal_id=item.id;
  return found;
end
$alias$;
revoke all on function public.smartscan_apply_catalog_alias(uuid,boolean) from public,anon,authenticated;
grant execute on function public.smartscan_apply_catalog_alias(uuid,boolean) to service_role;
commit;
