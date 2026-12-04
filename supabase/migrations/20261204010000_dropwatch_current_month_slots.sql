begin;

-- Rank the current New York calendar month before applying review state or brand
-- presentation order. This is the same pool used by the homepage and lookups.
create function public.dropwatch_current_month_slots()
returns table(target_id uuid,slot_number integer)
language sql stable security invoker set search_path='' as $$
  with bounds as (
    select (now() at time zone 'America/New_York')::date as today,
      (date_trunc('month',now() at time zone 'America/New_York')+interval '1 month')::date as next_month
  ), ranked as (
    select r.id,row_number() over(order by r.release_date,r.release_at nulls last,r.id)::integer as slot_number
    from public.releases r cross join bounds
    where r.published and r.release_date>=bounds.today and r.release_date<bounds.next_month
      and (r.release_at is null or r.release_at>now())
  )
  select id,slot_number from ranked where slot_number<=30 order by slot_number;
$$;
revoke all on function public.dropwatch_current_month_slots() from public,anon,authenticated;
grant execute on function public.dropwatch_current_month_slots() to service_role;

create or replace function public.dropwatch_claim_stockx_exact(p_manual boolean, p_max integer)
returns table(target_id uuid,target_brand text,target_sku text)
language plpgsql security invoker set search_path='' as $$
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
  from public.dropwatch_current_month_slots() slots join public.releases r on r.id=slots.target_id
  left join public.dropwatch_stockx_exact_attempts a on a.release_id=r.id
  left join public.dropwatch_stockx_catalog c on c.brand_key=r.brand_key
    and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
  where r.published and r.brand_key in ('jordan','nike','adidas','new balance','asics','reebok','gucci')
    and r.style_code_sku ~ '^[A-Z0-9][A-Z0-9 ._-]{2,63}$' and (r.style_code_sku ~ '[0-9]' or (r.brand_key='new balance' and r.style_code_sku ~ '^[A-Z]{5,12}$'))
    and (r.release_at>now() or (r.release_at is null and r.release_date>=eastern_day))
    and r.image_path is null and r.stockx_image_url is null
    and c.product->>'stockx_photo_candidate_url' is null
    and (a.attempted_at is null or a.attempted_at<now()-interval '7 days')
  order by slots.slot_number
  limit 1;
  if target_id is null then return; end if;
  select coalesce(max(sequence_number),0)+1 into next_sequence from public.dropwatch_stockx_requests;
  insert into public.dropwatch_stockx_requests values(eastern_day,next_slot,next_sequence);
  insert into public.dropwatch_stockx_exact_attempts(release_id) values(target_id)
    on conflict (release_id) do update set attempted_at=excluded.attempted_at;
  return next;
end;
$$;
revoke all on function public.dropwatch_claim_stockx_exact(boolean,integer) from public,anon,authenticated;
grant execute on function public.dropwatch_claim_stockx_exact(boolean,integer) to service_role;



-- Called only by the server when source-wide commercial permission has been verified.
-- Individual administrator approval still works for any row in the review queue.
create function public.dropwatch_autopublish_month_stockx_photos() returns integer
language sql security invoker set search_path='' as $$
  with changed as (
    update public.releases r set stockx_image_url=c.product->>'stockx_photo_candidate_url'
    from public.dropwatch_current_month_slots() s,public.dropwatch_stockx_catalog c
    where s.slot_number<=15 and r.id=s.target_id and r.published
      and r.image_path is null and r.stockx_image_url is null and r.image_url is null
      and c.brand_key=r.brand_key and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
      and length(c.product->>'stockx_photo_candidate_url')<=2048
      and c.product->>'stockx_photo_candidate_url' ~* '^https://images[.]stockx[.]com/images/[^/%?#]+[.](jpe?g|png|webp)([?][^#]*)?$'
    returning 1
  ) select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_autopublish_month_stockx_photos() from public,anon,authenticated;
grant execute on function public.dropwatch_autopublish_month_stockx_photos() to service_role;

notify pgrst,'reload schema';
commit;
