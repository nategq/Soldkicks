-- Isolated transaction only: no provider requests and no persistent fixture rows.
begin;
do $$
declare
  today date:=(now() at time zone 'America/New_York')::date;
  next_month date:=(date_trunc('month',now() at time zone 'America/New_York')+interval '1 month')::date;
  rolling_cap integer;
  jan_id uuid;
  end_id uuid;
  elapsed_id uuid;
  old_id uuid;
  far_id uuid;
  picked uuid;
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,release_at,published,status,calendar_archive,source_url)
    values('Jordan','QA Drop Already Timed','QADW-001',today,now()-interval '5 minutes',true,'confirmed',true,'https://www.nike.com/launch/t/soldkicks-window-qa') returning id into elapsed_id;
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,status,calendar_archive,source_url)
    values('Nike','QA Drop Yesterday','QADW-002',today-1,true,'confirmed',true,'https://www.nike.com/launch/t/soldkicks-window-qa') returning id into old_id;
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,status,calendar_archive,source_url)
    values('Jordan','QA Drop Next Month','QADW-003',next_month,true,'confirmed',true,'https://www.nike.com/launch/t/soldkicks-window-qa') returning id into jan_id;
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,status,calendar_archive,source_url)
    values('Jordan','QA Drop Day Sixty','QADW-004',today+60,true,'confirmed',true,'https://www.nike.com/launch/t/soldkicks-window-qa') returning id into end_id;
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,status,calendar_archive,source_url)
    values('Jordan','QA Drop Day Sixty-One','QADW-005',today+61,true,'confirmed',true,'https://www.nike.com/launch/t/soldkicks-window-qa') returning id into far_id;
  if (select count(*) from public.dropwatch_upcoming_month_slots() where target_id in (jan_id,end_id))<>2
    or exists(select 1 from public.dropwatch_upcoming_month_slots() where target_id in (old_id,elapsed_id,far_id))
  then raise exception 'Upcoming photo slots crossed the date window'; end if;
  if has_function_privilege('anon','public.dropwatch_upcoming_month_slots()','execute')
    or has_function_privilege('authenticated','public.dropwatch_upcoming_month_slots()','execute')
    or not has_function_privilege('service_role','public.dropwatch_upcoming_month_slots()','execute')
  then raise exception 'Incorrect permissions for slot selector'; end if;

  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
  values('jordan','QADW003','qa-drop-next-month',jsonb_build_object('stockx_photo_candidate_url','https://images.stockx.com/images/QA-Window-Test.jpg'));
  perform public.dropwatch_autopublish_month_stockx_photos();
  if not exists(select 1 from public.releases where id=jan_id and stockx_image_url is not null)
    or exists(select 1 from public.releases where id in(old_id,elapsed_id,far_id) and stockx_image_url is not null)
  then raise exception 'Future monthly photo publication failed'; end if;

  select count(*) into rolling_cap from public.dropwatch_stockx_requests where request_day between today-30 and today;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,31))
  then raise exception 'Claim exceeded the 30-request ceiling'; end if;
  if rolling_cap<30 then
    select target_id into picked from public.dropwatch_claim_stockx_exact(true,30);
    if picked is null or picked in (old_id,elapsed_id,far_id,jan_id)
      or not exists(select 1 from public.dropwatch_upcoming_month_slots() where target_id=picked)
    then raise exception 'Claim did not reserve a valid future drop'; end if;
  end if;
end;
$$;
rollback;
