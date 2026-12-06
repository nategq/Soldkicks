-- Disposable isolated test; no external requests are made and all fixtures roll back.
begin;
do $$
declare today date:=(now() at time zone 'America/New_York')::date;
declare id uuid; declare i integer; declare claimed_count integer; declare chosen_sku text;
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,status,calendar_archive,source_url)
  select 'Jordan','QA StockX Retro '||j,'DW36-QA-'||j,today+20,true,'confirmed',true,
         'https://www.nike.com/launch/t/stockx-cap-qa'
  from generate_series(1,9) j;
  insert into public.dropwatch_stockx_requests(request_day,slot,sequence_number)
    select today-d,1,d from generate_series(1,29) d;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(false,37)) then
    raise exception 'Excessive configured budget accepted';
  end if;
  select target_id into id from public.dropwatch_claim_stockx_exact(false,36);
  if id is null then raise exception 'Baseline daily slot is blocked'; end if;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,36)) then
    raise exception 'Second claim escaped pending guard';
  end if;
  perform public.dropwatch_record_stockx_quota(id,null,null,false);
  if exists(select 1 from public.dropwatch_claim_stockx_exact(false,36)) then
    raise exception 'Claim 31 escaped missing provider evidence';
  end if;
  -- Arrange an observation from a real test provider-shaped response instead of making a network request.
  update public.dropwatch_stockx_requests set provider_remaining=10,provider_resets_at=now()+interval '1 day',provider_free_40=true
    where sequence_number=30;
  select target_id into id from public.dropwatch_claim_stockx_exact(false,36);
  if id is null then raise exception 'A second scheduled request could not use slot 31'; end if;
  perform public.dropwatch_record_stockx_quota(id,9,86400,true);
  if exists(select 1 from public.dropwatch_claim_stockx_exact(false,36)) then
    raise exception 'A third scheduled request was claimed that day';
  end if;
  for i in 32..36 loop
    select target_id into id from public.dropwatch_claim_stockx_exact(true,36);
    if id is null then raise exception 'Missing verified slot %',i; end if;
    perform public.dropwatch_record_stockx_quota(id,40-i,86400,true);
  end loop;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,36))
    or exists(select 1 from public.dropwatch_claim_stockx_calls(today,30))
    or exists(select 1 from public.dropwatch_claim_stockx_manual()) then
    raise exception 'An endpoint escaped the aggregate cap';
  end if;
  select count(*) into claimed_count from public.dropwatch_stockx_requests where request_day between today-30 and today;
  if claimed_count<>36 then raise exception 'Ledger did not record exactly 36 calls'; end if;
end
$$;
rollback;
