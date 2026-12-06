begin;

-- Share the future window between exact-SKU reservation and publication.
-- Each month preserves the separate top-25 photo approval boundary.
create function public.dropwatch_upcoming_month_slots()
returns table(target_id uuid,slot_number integer)
language sql stable set search_path='' as $$
  with bounds as (
    select (now() at time zone 'America/New_York')::date as today
  ), ranked as (
    select r.id,r.release_date,
      row_number() over(
        partition by date_trunc('month',r.release_date::timestamp)
        order by r.release_date,r.release_at nulls last,r.id
      )::integer as slot_number
    from public.releases r cross join bounds
    where r.published and r.release_date between bounds.today and bounds.today+60
      and (r.release_at is null or r.release_at>now())
  )
  select id,slot_number from ranked where slot_number<=30 order by release_date,slot_number;
$$;

revoke all on function public.dropwatch_upcoming_month_slots() from public,anon,authenticated;
grant execute on function public.dropwatch_upcoming_month_slots() to service_role;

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
  with changed as (
    update public.releases r set stockx_image_url=c.product->>'stockx_photo_candidate_url'
    from public.dropwatch_upcoming_month_slots() s,public.dropwatch_stockx_catalog c
    where s.slot_number<=25 and r.id=s.target_id and r.published
      and r.image_path is null and r.stockx_image_url is null and r.image_url is null
      and c.brand_key=r.brand_key and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
      and length(c.product->>'stockx_photo_candidate_url')<=2048
      and c.product->>'stockx_photo_candidate_url' ~* '^https://images[.]stockx[.]com/images/[^/%?#]+[.](jpe?g|png|webp)([?][^#]*)?$'
    returning 1
  ) select count(*)::integer from changed;
$function$;

commit;
