-- Run after the migration in a disposable database or isolated Sandbox only.
begin;

do $check$
declare
  current_eastern date := (now() at time zone 'America/New_York')::date;
  kept uuid := gen_random_uuid();
  too_old uuid := gen_random_uuid();
  rumored uuid := gen_random_uuid();
  preexisting uuid := gen_random_uuid();
  exact_url text := 'https://images.stockx.com/images/dropwatch-rehearsal.jpg';
begin
  insert into public.releases(id,brand,model_name,style_code_sku,release_date,status,published,calendar_archive,retail_price_cents,source_url)
  values(kept,'ASICS','Photo queue fixture','ZZFIX621',current_eastern-6,'confirmed',true,true,17000,'https://www.asics.com/us/en-us/releases/'),
        (too_old,'ASICS','Old photo queue fixture','ZZFIX622',current_eastern-7,'confirmed',true,true,null,'https://www.asics.com/us/en-us/releases/'),
        (rumored,'ASICS','Rumored photo queue fixture','ZZFIX623',current_eastern-5,'rumored',true,true,null,'https://www.asics.com/us/en-us/releases/'),
        (preexisting,'ASICS','Illustrated photo queue fixture','ZZFIX624',current_eastern-5,'confirmed',true,true,null,'https://www.asics.com/us/en-us/releases/');
  update public.releases set image_path='fixture.jpg' where id=preexisting;

  if not exists(select from public.dropwatch_recent_photo_targets(now()) d where d.target_id=kept)
    or exists(select from public.dropwatch_recent_photo_targets(now()) d where d.target_id in (too_old,rumored,preexisting)) then
    raise exception 'Incorrect recent-photo target window';
  end if;
  if has_function_privilege('anon','public.dropwatch_recent_photo_targets(timestamptz)','execute')
    or has_function_privilege('authenticated','public.dropwatch_recent_photo_targets(timestamptz)','execute')
    or not has_function_privilege('service_role','public.dropwatch_recent_photo_targets(timestamptz)','execute') then
    raise exception 'Incorrect photo queue grants';
  end if;
  if has_function_privilege('anon','public.dropwatch_claim_stockx_exact(boolean,integer)','execute')
    or has_function_privilege('authenticated','public.dropwatch_autopublish_month_stockx_photos()','execute') then
    raise exception 'Existing moderation grants were broadened';
  end if;

  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
  values('nike','ZZFIX621','release fixture',jsonb_build_object('stockx_photo_candidate_url','https://images.stockx.com/images/wrong-brand.jpg'));
  perform public.dropwatch_autopublish_month_stockx_photos();
  if exists(select from public.releases where id=kept and stockx_image_url is not null) then
    raise exception 'Matched a different brand';
  end if;
  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
  values ('asics','ZZFIX621','release fixture',jsonb_build_object('stockx_photo_candidate_url',exact_url)),
         ('asics','ZZFIX622','release fixture',jsonb_build_object('stockx_photo_candidate_url',exact_url)),
         ('asics','ZZFIX623','release fixture',jsonb_build_object('stockx_photo_candidate_url',exact_url)),
         ('asics','ZZFIX624','release fixture',jsonb_build_object('stockx_photo_candidate_url',exact_url));
  perform public.dropwatch_autopublish_month_stockx_photos();
  if not exists(select from public.releases where id=kept and stockx_image_url=exact_url
      and model_name='Photo queue fixture' and retail_price_cents=17000 and release_date=current_eastern-6)
    or exists(select from public.releases where id in (too_old,rumored,preexisting) and stockx_image_url is not null) then
    raise exception 'Exact cached backfill is incorrect or altered release facts';
  end if;
end
$check$;

rollback;
