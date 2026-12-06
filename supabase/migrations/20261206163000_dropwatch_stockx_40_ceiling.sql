begin;

CREATE OR REPLACE FUNCTION public.dropwatch_claim_stockx_exact(p_manual boolean, p_max integer)
 RETURNS TABLE(target_id uuid, target_brand text, target_sku text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare eastern_day date := (now() at time zone 'America/New_York')::date;
declare used integer; next_slot integer; next_sequence integer;
declare last_quota public.dropwatch_stockx_requests%rowtype;
begin
  if p_manual is null or p_max is null or p_max not between 1 and 40 then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531780);
  select count(*) into used from public.dropwatch_stockx_requests
    where request_day between eastern_day-30 and eastern_day;
  select coalesce(max(slot),0)+1 into next_slot from public.dropwatch_stockx_requests where request_day=eastern_day;
  if used>=p_max or next_slot>(case when p_manual then 30 else case when p_max>30 then 2 else 1 end end) then return; end if;
  select * into last_quota from public.dropwatch_stockx_requests order by sequence_number desc limit 1;
  if last_quota.claimed_target is not null and last_quota.request_day=eastern_day and not last_quota.quota_recorded then return; end if;
  if last_quota.provider_remaining<=0 and coalesce(last_quota.provider_resets_at>now(),true) then return; end if;
  -- The last four are available only under a current, observed 40-call free hard limit.
  if last_quota.provider_remaining<=4 and coalesce(last_quota.provider_resets_at>now(),true)
    and (p_max<=36 or last_quota.provider_free_40 is not true or last_quota.provider_resets_at is null)
  then return; end if;
  if (used>=30 or (not p_manual and next_slot>1)) and (
    last_quota.provider_free_40 is not true or last_quota.provider_remaining is null
    or last_quota.provider_remaining<=(case when p_max>36 then 0 else 4 end)
    or last_quota.provider_resets_at is null or last_quota.provider_resets_at<=now()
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

commit;
