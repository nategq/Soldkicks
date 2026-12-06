-- Reuse the existing approved StockX photo pipeline for the Eastern homepage window.
-- No feed/license setting, request limit, release metadata or existing photo is changed.
begin;

create function public.dropwatch_recent_photo_targets(p_clock timestamptz default now())
returns table(target_id uuid, target_day date)
language sql stable set search_path to '' as $$
  with bounds as (
    select (p_clock at time zone 'America/New_York')::date as today
  )
  select r.id,r.release_date from public.releases r cross join bounds
  where r.published and r.status='confirmed'
    and r.release_date between bounds.today-6 and bounds.today
    and ((r.release_at is not null and r.release_at<=p_clock) or
      (r.release_at is null and r.release_date<bounds.today))
    and r.image_path is null and r.image_url is null and r.stockx_image_url is null
    and r.sneakerdb_image_url is null and r.rss_auto_image_url is null
$$;

revoke all on function public.dropwatch_recent_photo_targets(timestamptz) from public,anon,authenticated;
grant execute on function public.dropwatch_recent_photo_targets(timestamptz) to service_role;

CREATE OR REPLACE FUNCTION public.dropwatch_claim_stockx_exact(p_manual boolean, p_max integer)
 RETURNS TABLE(target_id uuid, target_brand text, target_sku text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare eastern_day date := (now() at time zone 'America/New_York')::date;
declare used integer; next_slot integer; next_sequence integer;
begin
  if p_manual is null or p_max is null or p_max not between 1 and 30 then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531780);
  select count(*) into used from public.dropwatch_stockx_requests
    where request_day between eastern_day-30 and eastern_day;
  select coalesce(max(slot),0)+1 into next_slot from public.dropwatch_stockx_requests where request_day=eastern_day;
  if used>=p_max or next_slot>(case when p_manual then 30 else 1 end) then return; end if;
  select r.id, r.brand, r.style_code_sku into target_id,target_brand,target_sku
  from (
    select s.target_id,s.slot_number,0 as priority,null::date as target_day
    from public.dropwatch_current_month_slots() s
    union all
    select recent.target_id,null::integer,1,recent.target_day
    from public.dropwatch_recent_photo_targets(now()) recent
  ) slots join public.releases r on r.id=slots.target_id
  left join public.dropwatch_stockx_exact_attempts a on a.release_id=r.id
  left join public.dropwatch_stockx_catalog c on c.brand_key=r.brand_key
    and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
  where r.published and r.brand_key in ('jordan','nike','adidas','new balance','asics','reebok','gucci')
    and r.style_code_sku ~ '^[A-Z0-9][A-Z0-9 ._-]{2,63}$' and (r.style_code_sku ~ '[0-9]' or (r.brand_key='new balance' and r.style_code_sku ~ '^[A-Z]{5,12}$'))
    and r.image_path is null and r.stockx_image_url is null and r.image_url is null
    and r.sneakerdb_image_url is null and r.rss_auto_image_url is null
    and c.product->>'stockx_photo_candidate_url' is null
    and (a.attempted_at is null or a.attempted_at<now()-interval '7 days')
  order by slots.priority,slots.slot_number nulls last,slots.target_day desc nulls last,r.id
  limit 1;
  if target_id is null then return; end if;
  select coalesce(max(sequence_number),0)+1 into next_sequence from public.dropwatch_stockx_requests;
  insert into public.dropwatch_stockx_requests values(eastern_day,next_slot,next_sequence);
  insert into public.dropwatch_stockx_exact_attempts(release_id) values(target_id)
    on conflict (release_id) do update set attempted_at=excluded.attempted_at;
  return next;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dropwatch_autopublish_month_stockx_photos()
 RETURNS integer
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with eligible as (
    select s.target_id from public.dropwatch_current_month_slots() s where s.slot_number<=25
    union
    select recent.target_id from public.dropwatch_recent_photo_targets(now()) recent
  ), changed as (
    update public.releases r set stockx_image_url=c.product->>'stockx_photo_candidate_url'
    from eligible s,public.dropwatch_stockx_catalog c
    where r.id=s.target_id and r.published
      and r.image_path is null and r.stockx_image_url is null and r.image_url is null
      and r.sneakerdb_image_url is null and r.rss_auto_image_url is null
      and c.brand_key=r.brand_key and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
      and length(c.product->>'stockx_photo_candidate_url')<=2048
      and c.product->>'stockx_photo_candidate_url' ~* '^https://images[.]stockx[.]com/images/[^/%?#]+[.](jpe?g|png|webp)([?][^#]*)?$'
    returning 1
  ) select count(*)::integer from changed;
$function$;

commit;
