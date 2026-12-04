begin;

create or replace function public.dropwatch_claim_stockx_calls(day_requested date, max_requests integer) returns setof integer
language plpgsql security invoker set search_path='' as $$
declare spent integer; prior integer; slots integer; i integer; current_sequence integer;
begin
  if day_requested is null or day_requested<>(now() at time zone 'America/New_York')::date
    or max_requests is null or max_requests not between 1 and 30 then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531780);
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
$$;
revoke all on function public.dropwatch_claim_stockx_calls(date,integer) from public,anon,authenticated;
grant execute on function public.dropwatch_claim_stockx_calls(date,integer) to service_role;


create function public.dropwatch_claim_stockx_manual() returns setof integer
language plpgsql security invoker set search_path='' as $$
declare today date := (now() at time zone 'America/New_York')::date;
declare used integer; next_slot integer; next_sequence integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(839531780);
  select count(*) into used from public.dropwatch_stockx_requests
    where request_day between today-30 and today;
  select coalesce(max(slot),0)+1 into next_slot from public.dropwatch_stockx_requests where request_day=today;
  if used>=30 or next_slot>2 then return; end if;
  select coalesce(max(sequence_number),0)+1 into next_sequence from public.dropwatch_stockx_requests;
  insert into public.dropwatch_stockx_requests values(today,next_slot,next_sequence);
  return next next_sequence;
end;
$$;
revoke all on function public.dropwatch_claim_stockx_manual() from public,anon,authenticated;
grant execute on function public.dropwatch_claim_stockx_manual() to service_role;

-- A provider-only identifier stays private. Match by full model plus exact colorway
-- or date only when the fit is unique in both directions. Exact SKUs take priority.
create or replace function public.dropwatch_enrich_stockx() returns integer
language sql security invoker set search_path='' as $$
  with matched as (
    select r.id,c.product,c.brand_key,c.style_key,c.style_key not like 'STOCKX:%' as exact
    from public.releases r join public.dropwatch_stockx_catalog c on c.brand_key=r.brand_key and (
      (c.style_key not like 'STOCKX:%' and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g'))
      or (c.style_key like 'STOCKX:%'
          and length(c.model_key)>5
          and c.model_key=btrim(regexp_replace(lower(r.model_name),'[^a-z0-9]+',' ','g'))
          and (
            (nullif(c.product->>'release_date','')=r.release_date::text and
             (r.colorway is null or c.product->>'colorway' is null or
              regexp_replace(lower(r.colorway),'[^a-z0-9]','','g')=regexp_replace(lower(c.product->>'colorway'),'[^a-z0-9]','','g')))
            or ((c.product->>'release_date' is null or r.release_date is null) and length(r.colorway)>0 and
              regexp_replace(lower(r.colorway),'[^a-z0-9]','','g')=regexp_replace(lower(c.product->>'colorway'),'[^a-z0-9]','','g'))
          ))
    )
  ), ranked as (
    select *,count(*) over(partition by brand_key,style_key) as release_count,
      count(*) over(partition by id,exact) as source_count from matched
  ), chosen as (
    select distinct on(id) id,product from ranked where release_count=1 and source_count=1
    order by id,exact desc
  ), changed as (
    update public.releases r set stockx_image_url=coalesce(c.product->>'image_url',r.stockx_image_url),
      retail_price_cents=coalesce(r.retail_price_cents,(c.product->>'retail_price_cents')::integer)
    from chosen c where r.id=c.id
      and ((c.product->>'image_url' is not null and r.stockx_image_url is distinct from c.product->>'image_url')
          or (r.retail_price_cents is null and c.product->>'retail_price_cents' is not null))
    returning 1
  ) select count(*)::integer from changed;
$$;

notify pgrst, 'reload schema';
commit;
