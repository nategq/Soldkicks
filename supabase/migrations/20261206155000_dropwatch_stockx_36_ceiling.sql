begin;
-- Store only numerical quota evidence, never API credentials or response payloads.
alter table public.dropwatch_stockx_requests
  add column if not exists claimed_target uuid,
  add column if not exists quota_recorded boolean not null default false,
  add column if not exists provider_remaining bigint,
  add column if not exists provider_resets_at timestamptz,
  add column if not exists provider_free_40 boolean not null default false;

create or replace function public.dropwatch_record_stockx_quota(
  p_target uuid,p_remaining bigint,p_reset_seconds integer,p_free_40 boolean
) returns void language plpgsql set search_path='' as $$
begin
  if p_target is null or p_remaining<0 or p_remaining>1000000000000
    or p_reset_seconds<0 or p_reset_seconds>2678400 then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531780);
  update public.dropwatch_stockx_requests
    set quota_recorded=true,provider_remaining=p_remaining,
        provider_resets_at=case when p_reset_seconds is not null then now()+p_reset_seconds*interval '1 second' end,
        provider_free_40=coalesce(p_free_40,false)
    where sequence_number=(select max(sequence_number) from public.dropwatch_stockx_requests)
      and request_day=(now() at time zone 'America/New_York')::date
      and claimed_target=p_target and not quota_recorded;
end;
$$;
revoke all on function public.dropwatch_record_stockx_quota(uuid,bigint,integer,boolean) from public,anon,authenticated;
grant execute on function public.dropwatch_record_stockx_quota(uuid,bigint,integer,boolean) to service_role;

CREATE OR REPLACE FUNCTION public.dropwatch_claim_stockx_exact(p_manual boolean, p_max integer)
 RETURNS TABLE(target_id uuid, target_brand text, target_sku text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare eastern_day date := (now() at time zone 'America/New_York')::date;
declare used integer; next_slot integer; next_sequence integer;
declare last_quota public.dropwatch_stockx_requests%rowtype;
begin
  if p_manual is null or p_max is null or p_max not between 1 and 36 then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531780);
  select count(*) into used from public.dropwatch_stockx_requests
    where request_day between eastern_day-30 and eastern_day;
  select coalesce(max(slot),0)+1 into next_slot from public.dropwatch_stockx_requests where request_day=eastern_day;
  if used>=p_max or next_slot>(case when p_manual then 30 else case when p_max>30 then 2 else 1 end end) then return; end if;
  select * into last_quota from public.dropwatch_stockx_requests order by sequence_number desc limit 1;
  if last_quota.claimed_target is not null and last_quota.request_day=eastern_day and not last_quota.quota_recorded then return; end if;
  if last_quota.provider_remaining<=4 and coalesce(last_quota.provider_resets_at>now(),true) then return; end if;
  -- Extra calls never bootstrap their own evidence. Require a fresh 40-call
  -- free-plan observation of at least 5 remaining before reserving them.
  if (used>=30 or (not p_manual and next_slot>1)) and (
    last_quota.provider_free_40 is not true or last_quota.provider_remaining is null
    or last_quota.provider_remaining<=4 or last_quota.provider_resets_at is null
    or last_quota.provider_resets_at<=now()
  ) then return; end if;
  with recent_by_brand as (
    select old_release.brand_key,count(*) as attempts
    from public.dropwatch_stockx_exact_attempts recent
    join public.releases old_release on old_release.id=recent.release_id
    where recent.attempted_at>=now()-interval '31 days'
      and old_release.brand_key in ('jordan','nike','adidas','new balance','asics','reebok','gucci')
    group by old_release.brand_key
  ), mix as (
    select coalesce(sum(attempts),0)::bigint as total,
      coalesce(sum(attempts) filter (where brand_key='jordan'),0)::bigint as jordan,
      coalesce(sum(attempts) filter (where brand_key='nike'),0)::bigint as nike,
      coalesce(sum(attempts) filter (where brand_key not in ('jordan','nike')),0)::bigint as other
    from recent_by_brand
  )
  select r.id, r.brand, r.style_code_sku into target_id,target_brand,target_sku
  from public.dropwatch_upcoming_month_slots() slots
  join public.releases r on r.id=slots.target_id
  cross join mix
  left join recent_by_brand by_brand on by_brand.brand_key=r.brand_key
  left join public.dropwatch_stockx_exact_attempts a on a.release_id=r.id
  left join public.dropwatch_stockx_catalog c on c.brand_key=r.brand_key
    and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
  where r.published and r.status='confirmed' and r.brand_key in ('jordan','nike','adidas','new balance','asics','reebok','gucci')
    and r.style_code_sku ~ '^[A-Z0-9][A-Z0-9 ._-]{2,63}$' and (r.style_code_sku ~ '[0-9]' or (r.brand_key='new balance' and r.style_code_sku ~ '^[A-Z]{5,12}$'))
    and (r.release_at>now() or (r.release_at is null and r.release_date>=eastern_day))
    and r.image_path is null and r.image_url is null and r.stockx_image_url is null
    and c.product->>'stockx_photo_candidate_url' is null
    and (a.attempted_at is null or a.attempted_at<now()-interval '7 days')
  order by public.dropwatch_brand_mix_score(r.brand_key,mix.total,mix.jordan,mix.nike,mix.other) desc,
    case when r.brand_key not in ('jordan','nike') then coalesce(by_brand.attempts,0) else 0 end,
    r.featured desc,
    (r.brand_key='jordan' and r.model_name ~* '(^|[^a-z])(retro|og)([^a-z]|$)') desc,
    r.release_date, slots.slot_number
  limit 1;
  if target_id is null then return; end if;
  select coalesce(max(sequence_number),0)+1 into next_sequence from public.dropwatch_stockx_requests;
  insert into public.dropwatch_stockx_requests(request_day,slot,sequence_number,claimed_target)
    values(eastern_day,next_slot,next_sequence,target_id);
  insert into public.dropwatch_stockx_exact_attempts(release_id) values(target_id)
    on conflict (release_id) do update set attempted_at=excluded.attempted_at;
  return next;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dropwatch_claim_stockx_calls(day_requested date, max_requests integer)
 RETURNS SETOF integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare spent integer; prior integer; slots integer; i integer; current_sequence integer;
begin
  if day_requested is null or day_requested<>(now() at time zone 'America/New_York')::date
    or max_requests is null or max_requests not between 1 and 30 then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531780);
  -- The old identity/backfill entry points cannot bypass an exact request in flight or a known low balance.
  if exists (
    select 1 from public.dropwatch_stockx_requests q
    where q.sequence_number=(select max(sequence_number) from public.dropwatch_stockx_requests)
      and ((q.provider_remaining<=4 and coalesce(q.provider_resets_at>now(),true))
        or (q.claimed_target is not null and not q.quota_recorded
          and q.request_day=(now() at time zone 'America/New_York')::date))
  ) then return; end if;
  select count(*) into spent from public.dropwatch_stockx_requests where request_day between day_requested-30 and day_requested;
  select count(*) into prior from public.dropwatch_stockx_requests where request_day=day_requested;
  if prior>0 then return; end if;
  slots:=least(max_requests-spent,case when (extract(day from day_requested)::integer-1)%4=0 then 2 else 1 end);
  if slots<1 then return; end if;
  select coalesce(max(sequence_number),0) into current_sequence from public.dropwatch_stockx_requests;
  for i in 1..slots loop
    insert into public.dropwatch_stockx_requests values(day_requested,i,current_sequence+i);
    return next current_sequence+i;
  end loop;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dropwatch_claim_stockx_manual()
 RETURNS SETOF integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare today date := (now() at time zone 'America/New_York')::date;
declare used integer; next_slot integer; next_sequence integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(839531780);
  -- The old identity/backfill entry points cannot bypass an exact request in flight or a known low balance.
  if exists (
    select 1 from public.dropwatch_stockx_requests q
    where q.sequence_number=(select max(sequence_number) from public.dropwatch_stockx_requests)
      and ((q.provider_remaining<=4 and coalesce(q.provider_resets_at>now(),true))
        or (q.claimed_target is not null and not q.quota_recorded
          and q.request_day=(now() at time zone 'America/New_York')::date))
  ) then return; end if;
  select count(*) into used from public.dropwatch_stockx_requests
    where request_day between today-30 and today;
  select coalesce(max(slot),0)+1 into next_slot from public.dropwatch_stockx_requests where request_day=today;
  if used>=30 or next_slot>2 then return; end if;
  select coalesce(max(sequence_number),0)+1 into next_sequence from public.dropwatch_stockx_requests;
  insert into public.dropwatch_stockx_requests values(today,next_slot,next_sequence);
  return next next_sequence;
end;
$function$;

commit;
