-- Additive preview schema. No production application is authorized by this file.
begin;
create table public.smartscan_learning_votes(
  scan_id uuid primary key,
  client_key text not null check(client_key ~ '^[A-Za-z0-9_-]{43}$'),
  original_catalog_id uuid references public.sneaker_catalog(id) on delete set null,
  selected_catalog_id uuid references public.sneaker_catalog(id) on delete set null,
  validated_catalog_id uuid references public.sneaker_catalog(id) on delete set null,
  action text not null check(action in ('approve','reject','edit')),
  outcome text not null check(outcome in ('confirmed','queued','rejected')),
  review_status text not null default 'pending' check(review_status in ('pending','approved','rejected')),
  evidence_bands text[] not null default '{}' check(cardinality(evidence_bands) in (0,8)),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
create index smartscan_learning_evidence_idx on public.smartscan_learning_votes using gin(evidence_bands);
create index smartscan_learning_client_idx on public.smartscan_learning_votes(client_key,created_at desc);
create index smartscan_learning_recent_idx on public.smartscan_learning_votes(created_at desc);
create index smartscan_learning_pattern_idx on public.smartscan_learning_votes(original_catalog_id,selected_catalog_id)
  where action='edit';
alter table public.smartscan_learning_votes enable row level security;
revoke all on table public.smartscan_learning_votes from public,anon,authenticated,service_role;

create function public.smartscan_learning_valid_bands(p_bands text[])
returns boolean language sql immutable set search_path='' as $$
  select cardinality(p_bands) in (0,8) and cardinality(p_bands)=count(distinct value)
    and coalesce(bool_and(value ~ '^[A-Za-z0-9_-]{14}$'),true)
  from unnest(p_bands) value
$$;

create function public.smartscan_record_learning_feedback(
  p_scan uuid,p_client text,p_action text,p_original uuid,p_exact boolean,p_selected uuid,
  p_model text,p_style text,p_size text,p_bands text[]
) returns text language plpgsql security definer set search_path='' as $$
declare v_outcome text;
declare v_existing public.smartscan_learning_votes;
declare v_query_bands text[]:=coalesce(p_bands,'{}');
declare v_utc_start timestamptz:=date_trunc('day',coalesce(statement_timestamp(),now()),'UTC');
begin
  if p_scan is null or p_client is null or p_client !~ '^[A-Za-z0-9_-]{43}$'
    or p_action is null or p_action not in ('approve','reject','edit')
    or public.smartscan_learning_valid_bands(v_query_bands) is distinct from true
    or (p_exact and cardinality(v_query_bands)>0)
  then return null; end if;
  if p_original is not null and not exists(select 1 from public.sneaker_catalog where id=p_original and review_status='approved')
    then return null; end if;
  if p_selected is not null and not exists(select 1 from public.sneaker_catalog where id=p_selected and review_status='approved')
    then return null; end if;
  if p_action='reject' and (p_original is null or (p_selected is not null and p_selected<>p_original)
      or p_model is not null or p_style is not null or p_size is not null) then return null; end if;
  perform pg_advisory_xact_lock(112314002);
  select * into v_existing from public.smartscan_learning_votes where scan_id=p_scan;
  if found then
    return case when (v_existing.client_key,v_existing.action,v_existing.original_catalog_id,v_existing.selected_catalog_id,v_existing.evidence_bands)
      is not distinct from (p_client,p_action,p_original,p_selected,v_query_bands)
      then v_existing.outcome else null end;
  end if;
  -- Keep a bounded storage budget for untrusted community signals. Exhaustion
  -- leaves the existing catalog and camera usable; no cleanup/audit data deletion.
  if pg_total_relation_size('public.smartscan_learning_votes'::regclass)>=64*1024*1024 then return 'full'; end if;
  if (select count(*) from public.smartscan_learning_votes where client_key=p_client and created_at>=v_utc_start)>=20
    or (select count(*) from public.smartscan_learning_votes where created_at>=v_utc_start)>=500
    then return 'full'; end if;
  -- Same requester, same physical cluster, same candidate/day counts once. A
  -- different angle from the same requester cannot create independent support.
  if cardinality(v_query_bands)=8 and exists(
    select 1 from public.smartscan_learning_votes v where v.client_key=p_client
      and v.created_at>=v_utc_start and v.action=p_action and v.original_catalog_id is not distinct from p_original
      and v.selected_catalog_id is not distinct from p_selected and v.evidence_bands && v_query_bands
      and (select count(*) from unnest(v.evidence_bands) b where b=any(v_query_bands))>=2
  ) then return case when p_action='reject' then 'rejected' else 'queued' end; end if;

  if p_action='reject' then
    v_outcome:='rejected';
  else
    -- Preserve the existing corrections/size queue and exact-SKU ranking.
    v_outcome:=public.public_smartscan_feedback_with_size(p_scan,p_client,p_action,p_original,p_exact,p_selected,p_model,p_style,p_size);
    if v_outcome is null or v_outcome='full' then return v_outcome; end if;
  end if;
  insert into public.smartscan_learning_votes(scan_id,client_key,original_catalog_id,selected_catalog_id,action,outcome,evidence_bands)
    values(p_scan,p_client,p_original,p_selected,p_action,v_outcome,v_query_bands);
  return v_outcome;
end
$$;

create function public.smartscan_learning_rank(p_ids uuid[],p_bands text[])
returns table(catalog_id uuid,positives integer,negatives integer)
language sql stable security definer set search_path='' as $$
  with relevant as (
    select v.*
    from public.smartscan_learning_votes v
    where cardinality(p_ids) between 1 and 12 and cardinality(p_bands)=8
      and public.smartscan_learning_valid_bands(p_bands) and v.evidence_bands && p_bands
      and (v.original_catalog_id=any(p_ids) or v.validated_catalog_id=any(p_ids))
      and (select count(*) from unnest(v.evidence_bands) b where b=any(p_bands))>=2
  ), evidence as (
    select validated_catalog_id as id,client_key,1 as n from relevant
      where review_status='approved' and validated_catalog_id=any(p_ids)
    union all
    select original_catalog_id,client_key,-1 from relevant
      where original_catalog_id=any(p_ids) and (
        (action='reject' and review_status<>'rejected')
        or (action='edit' and review_status='approved' and validated_catalog_id<>original_catalog_id))
  ), per_requester as (
    select e.id,e.client_key,sign(sum(n)) as direction from (select distinct * from evidence) e group by 1,2
  )
  select r.id,least(count(*) filter(where direction=1),50)::integer,least(count(*) filter(where direction=-1),50)::integer
    from per_requester r join public.sneaker_catalog c on c.id=r.id and c.review_status='approved'
    group by r.id
$$;

create function public.smartscan_admin_review_feedback(p_feedback uuid,p_decision text)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_vote public.smartscan_learning_votes;
declare v_queue public.public_smartscan_feedback_queue;
declare v_verified uuid;
declare v_verified_ids uuid[];
begin
  if p_decision is null or p_decision not in ('approve','reject') then return false; end if;
  perform pg_advisory_xact_lock(112314002);
  select * into v_vote from public.smartscan_learning_votes where scan_id=p_feedback for update;
  if not found or v_vote.review_status<>'pending' or v_vote.action='reject' then return false; end if;
  select * into v_queue from public.public_smartscan_feedback_queue where scan_id=p_feedback and outcome='queued' and reviewed_at is null for update;
  if not found then return false; end if;
  if p_decision='approve' then
    if v_vote.action='approve' then v_verified:=v_vote.original_catalog_id;
    else v_verified:=v_vote.selected_catalog_id; end if;
    if v_verified is null and v_queue.proposed_style is not null then
      select array_agg(id) into v_verified_ids from public.sneaker_catalog
       where review_status='approved' and upper(style_code)=upper(v_queue.proposed_style);
      if cardinality(v_verified_ids)=1 then v_verified:=v_verified_ids[1]; end if;
    end if;
    if not exists(select 1 from public.sneaker_catalog where id=v_verified and review_status='approved')
      then return false; end if;
  end if;
  update public.smartscan_learning_votes set validated_catalog_id=v_verified,reviewed_at=clock_timestamp(),
    review_status=case when p_decision='approve' then 'approved' else 'rejected' end where scan_id=p_feedback;
  update public.public_smartscan_feedback_queue set reviewed_at=clock_timestamp() where scan_id=p_feedback;
  return true;
end
$$;

create function public.smartscan_learning_stats()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'positive',count(*) filter(where action='approve' and client_key not like 'QA-SMARTSCAN2-%'),
    'negative',count(*) filter(where action='reject' and client_key not like 'QA-SMARTSCAN2-%'),
    'corrections',count(*) filter(where action='edit' and client_key not like 'QA-SMARTSCAN2-%'),
    'reviewed',count(*) filter(where reviewed_at is not null and client_key not like 'QA-SMARTSCAN2-%'),
    'fixture_feedback',count(*) filter(where client_key like 'QA-SMARTSCAN2-%'),
    'mismatches',coalesce((select jsonb_agg(to_jsonb(m)) from (
       select v.original_catalog_id,coalesce(v.validated_catalog_id,v.selected_catalog_id) as selected_catalog_id,
         count(distinct v.client_key) as reports
       from public.smartscan_learning_votes v where v.action='edit' and v.review_status<>'rejected' and v.client_key not like 'QA-SMARTSCAN2-%'
         and v.original_catalog_id is not null and coalesce(v.validated_catalog_id,v.selected_catalog_id)<>v.original_catalog_id
       group by 1,2 order by 3 desc,1,2 limit 20
    ) m),'[]'::jsonb)
  ) from public.smartscan_learning_votes
$$;

revoke all on function public.smartscan_learning_valid_bands(text[]),
  public.smartscan_record_learning_feedback(uuid,text,text,uuid,boolean,uuid,text,text,text,text[]),
  public.smartscan_learning_rank(uuid[],text[]),
  public.smartscan_admin_review_feedback(uuid,text),public.smartscan_learning_stats() from public,anon,authenticated;
grant execute on function public.smartscan_record_learning_feedback(uuid,text,text,uuid,boolean,uuid,text,text,text,text[]),
  public.smartscan_learning_rank(uuid[],text[]),
  public.smartscan_admin_review_feedback(uuid,text),public.smartscan_learning_stats() to service_role;
commit;
