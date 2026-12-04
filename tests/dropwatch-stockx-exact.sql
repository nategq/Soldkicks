begin;
set local role service_role;
do $$
declare today date := (now() at time zone 'America/New_York')::date;
declare choice text;
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
    values('Nike','Nike Target','XX-100',today+1,true),
      ('Jordan','Jordan Target','XX-200',today+2,true),
      ('Jordan','Old','XX-999',today-1,true);
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,31)) then raise exception 'Quota exceeds 30'; end if;
  select target_sku into choice from public.dropwatch_claim_stockx_exact(false,30);
  if choice is distinct from 'XX-200' then raise exception 'Jordan did not come first'; end if;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(false,30)) then raise exception 'Daily scheduled call replayed'; end if;
  select target_sku into choice from public.dropwatch_claim_stockx_exact(true,30);
  if choice is distinct from 'XX-100' then raise exception 'Retry skipped Nike or repeated Jordan'; end if;
  insert into public.dropwatch_stockx_requests values(today,3,3);
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,30)) then raise exception 'Excessive daily calls'; end if;
end;
$$;
rollback;
