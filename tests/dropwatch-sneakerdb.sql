begin;
do $$
begin
  if has_table_privilege('anon','public.dropwatch_sneakerdb_progress','select') or
     has_function_privilege('authenticated','public.dropwatch_import_sneakerdb(jsonb)','execute') or
     has_function_privilege('anon','public.dropwatch_auto_rss_photos(uuid[],text[])','execute') or
     has_function_privilege('anon','public.dropwatch_claim_sneakerdb_run(date,integer)','execute') or
     has_table_privilege('authenticated','public.dropwatch_sneakerdb_request_budget','select') then
    raise exception 'Provider imports are accessible to public roles';
  end if;
end;
$$;
set local role service_role;
do $$
declare test_id uuid;
declare payload jsonb := '[{"brand":"Jordan","style_code_sku":"KDB-001","model_name":"KicksDB fixture","release_date":"2026-08-10","retail_price_cents":18000,"source_url":"https://thesneakerdatabase.com/sneakers","image_url":"https://images.stockx.com/images/example.jpg"}]'::jsonb;
begin
  if public.dropwatch_import_sneakerdb(payload || payload)<>1 then
    raise exception 'KicksDB import does not deduplicate';
  end if;
  if public.dropwatch_import_sneakerdb(payload)<>0 then raise exception 'KicksDB replay changed a row'; end if;
  select id into strict test_id from public.releases
  where style_key='KDB-001' and status='rumored' and sneakerdb_managed and published and calendar_archive
    and sneakerdb_image_url is not null and retail_price_cents=18000;
  payload:=jsonb_set(payload,'{0,release_date}','"2026-08-12"');
  if public.dropwatch_import_sneakerdb(payload)<>1 then raise exception 'Provider date update was dropped'; end if;
  if not exists(select 1 from public.releases where id=test_id and release_date='2026-08-12' and release_changed_at is not null) then
    raise exception 'Provider date revision not saved';
  end if;
  update public.releases set status='confirmed',source_url='https://www.nike.com/launch',retail_price_cents=19500 where id=test_id;
  payload:=jsonb_set(payload,'{0,release_date}','"2026-08-13"');
  if public.dropwatch_import_sneakerdb(payload)<>0 then raise exception 'Provider overwrote verified date or price'; end if;
  insert into public.dropwatch_rss_photo_candidates(release_id,brand_key,style_key,image_url,article_url,publisher)
  values(test_id,'jordan','KDB-001','https://sneakernews.com/photo.jpg','https://sneakernews.com/post','Sneaker News');
  if public.dropwatch_auto_rss_photos(array[test_id],array['Nice Kicks'])<>0 then
    raise exception 'Unlicensed publisher was accepted';
  end if;
  if public.dropwatch_auto_rss_photos(array[test_id],array['Sneaker News'])<>1 then
    raise exception 'Licensed exact match was not accepted';
  end if;
  update public.releases set style_code_sku='KDB-002' where id=test_id;
  if exists(select 1 from public.releases where id=test_id and (rss_auto_image_url is not null or sneakerdb_image_url is not null or sneakerdb_managed)) then
    raise exception 'New SKU retained previous photos or provider management';
  end if;
end;
$$;
do $$
declare today date := (now() at time zone 'America/New_York')::date;
begin
  insert into public.dropwatch_sneakerdb_request_budget(request_day,reserved) values(today-1,12);
  if public.dropwatch_claim_sneakerdb_run(today,12) then raise exception 'Budget exceeded'; end if;
  if not public.dropwatch_claim_sneakerdb_run(today,24) then raise exception 'Allowed quota rejected'; end if;
  if public.dropwatch_claim_sneakerdb_run(today,372) then raise exception 'Daily run executed twice'; end if;
end;
$$;
rollback;
