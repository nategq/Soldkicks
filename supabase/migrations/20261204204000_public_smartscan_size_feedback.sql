begin;

alter table public.public_smartscan_feedback_queue add column proposed_size_tag text
  check(proposed_size_tag is null or (
    action='edit' and proposed_size_tag ~ '^((US|UK|EU|CM|JP) )?[0-9]{1,3}([.,][0-9]{1,2}| (1/2|1/3|2/3))?( ?[CMWY])?$'
  ));
create table public.sneaker_catalog_verified_size_tags(
  catalog_id uuid not null references public.sneaker_catalog(id) on delete cascade,
  size_tag text not null check(size_tag ~ '^((US|UK|EU|CM|JP) )?[0-9]{1,3}([.,][0-9]{1,2}| (1/2|1/3|2/3))?( ?[CMWY])?$'),
  approved_at timestamptz not null default now(),
  primary key(catalog_id,size_tag)
);
alter table public.sneaker_catalog_verified_size_tags enable row level security;
revoke all on public.sneaker_catalog_verified_size_tags from public,anon,authenticated;
grant select on public.sneaker_catalog_verified_size_tags to service_role;

create function public.public_smartscan_feedback_with_size(
  p_scan uuid,p_client text,p_action text,p_original uuid,p_exact boolean,p_selected uuid,
  p_model text,p_style text,p_size text
) returns text language plpgsql security definer set search_path='' as $$
declare result text;
declare prior public.public_smartscan_feedback_queue;
begin
  if p_size is not null and (p_action is distinct from 'edit'
    or p_size !~ '^((US|UK|EU|CM|JP) )?[0-9]{1,3}([.,][0-9]{1,2}| (1/2|1/3|2/3))?( ?[CMWY])?$') then return null; end if;
  -- Reuse the existing feedback RPC's transaction lock and queue/rate protection.
  perform pg_advisory_xact_lock(112314001);
  select * into prior from public.public_smartscan_feedback_queue where scan_id=p_scan;
  if found then
    if (prior.action,prior.catalog_id,prior.selected_catalog_id,prior.proposed_model,prior.proposed_style,prior.proposed_size_tag)
      is distinct from (p_action,p_original,p_selected,p_model,p_style,p_size) then return null; end if;
    return prior.outcome;
  end if;
  result:=public.public_smartscan_feedback(p_scan,p_client,p_action,p_original,p_exact,p_selected,p_model,p_style);
  if result='queued' and p_size is not null then
    update public.public_smartscan_feedback_queue set proposed_size_tag=p_size where scan_id=p_scan;
  end if;
  return result;
end
$$;

create function public.public_smartscan_review_size(p_scan uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare candidate public.public_smartscan_feedback_queue;
begin
  select * into candidate from public.public_smartscan_feedback_queue where scan_id=p_scan for update;
  if not found or candidate.outcome<>'queued' or candidate.reviewed_at is not null
    or candidate.action<>'edit' or candidate.proposed_size_tag is null or candidate.selected_catalog_id is null
    or not exists(select 1 from public.sneaker_catalog where id=candidate.selected_catalog_id and review_status='approved')
    then return false; end if;
  insert into public.sneaker_catalog_verified_size_tags(catalog_id,size_tag)
    values(candidate.selected_catalog_id,candidate.proposed_size_tag) on conflict do nothing;
  update public.public_smartscan_feedback_queue set reviewed_at=now() where scan_id=p_scan;
  return true;
end
$$;

-- Exact-scan corroboration is only a bounded ranking signal for approved results.
-- It cannot approve an identity, add a catalog image, or replace a reference vector.
create function public.public_smartscan_exact_rank(p_ids uuid[])
returns table(catalog_id uuid,confirmations integer) language sql stable security definer set search_path='' as $$
  select s.catalog_id,least(count(distinct s.client_key),20)::integer
  from public.public_smartscan_match_signals s
  join public.sneaker_catalog c on c.id=s.catalog_id and c.review_status='approved'
  where cardinality(p_ids) between 1 and 6 and s.catalog_id=any(p_ids)
    and s.voted_on >= (now() at time zone 'UTC')::date - 30
  group by s.catalog_id
$$;

revoke all on function public.public_smartscan_feedback_with_size(uuid,text,text,uuid,boolean,uuid,text,text,text),
  public.public_smartscan_review_size(uuid),public.public_smartscan_exact_rank(uuid[]) from public,anon,authenticated;
grant execute on function public.public_smartscan_feedback_with_size(uuid,text,text,uuid,boolean,uuid,text,text,text),
  public.public_smartscan_review_size(uuid),public.public_smartscan_exact_rank(uuid[]) to service_role;
commit;
