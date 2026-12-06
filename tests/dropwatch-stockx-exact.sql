begin;
set local role service_role;
do $$
declare today date := (now() at time zone 'America/New_York')::date;
declare choice text;
declare chosen_id uuid;
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,status,source_url,calendar_archive,featured)
    values('Nike','Nike Target','XX-100',today,true,'confirmed','https://www.nike.com/launch/t/stockx-exact-qa',true,true),
      ('Jordan','Jordan Retro Target','XX-200',today,true,'confirmed','https://www.nike.com/launch/t/stockx-exact-qa',true,true),
      ('Jordan','Old','XX-999',today-1,true,'confirmed','https://www.nike.com/launch/t/stockx-exact-qa',true,true);
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,37)) then raise exception 'Quota exceeds 36'; end if;
  select target_sku,target_id into choice,chosen_id from public.dropwatch_claim_stockx_exact(false,30);
  if choice is distinct from 'XX-200' then raise exception 'Jordan did not come first'; end if;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(false,30)) then raise exception 'Daily scheduled call replayed'; end if;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,30)) then raise exception 'Claim overlapped unreported call'; end if;
  perform public.dropwatch_record_stockx_quota(chosen_id,10,3600,true);
  select target_sku,target_id into choice,chosen_id from public.dropwatch_claim_stockx_exact(true,30);
  if choice is distinct from 'XX-100' then raise exception 'Retry skipped Nike or repeated Jordan'; end if;
  perform public.dropwatch_record_stockx_quota(chosen_id,4,3600,true);
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,30)) then raise exception 'Provider buffer exhausted'; end if;
end;
$$;
rollback;
