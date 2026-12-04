begin;
do $$
begin
  if has_table_privilege('anon','public.dropwatch_stockx_catalog','select')
    or has_function_privilege('authenticated','public.dropwatch_claim_stockx_calls(date,integer)','execute') then
    raise exception 'StockX jobs or cache are public';
  end if;
end;
$$;
set local role service_role;
do $$
declare today date := (now() at time zone 'America/New_York')::date;
declare uses integer;
begin
  insert into public.dropwatch_stockx_requests values(today-1,1,1);
  select count(*) into uses from public.dropwatch_claim_stockx_calls(today,1);
  if uses<>0 then raise exception 'Rolling quota exceeded'; end if;
  select count(*) into uses from public.dropwatch_claim_stockx_calls(today,2);
  if uses<>1 then raise exception 'Expected one remaining request'; end if;
  if exists(select 1 from public.dropwatch_claim_stockx_calls(today,40)) then raise exception 'Daily claims replayed'; end if;

  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
  values('Jordan','Exact model','XX-1234',current_date,true),('Jordan','Exact model','XX-1235',current_date,true);
  perform public.dropwatch_import_sneakerdb('[{"brand":"Jordan","model_name":"Exact model","style_code_sku":"XX 1234","release_date":"2026-12-31","source_url":"https://thesneakerdatabase.com/sneakers"}]'::jsonb);
  if (select count(*) from public.releases where brand_key='jordan' and model_name='Exact model')<>2 then
    raise exception 'TG4 duplicated the same normalized exact SKU';
  end if;
  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
  values('jordan','XX1234','exact model','{"retail_price_cents":19500,"image_url":"https://images.stockx.com/images/exact.jpg"}');
  if public.dropwatch_enrich_stockx()<>1 then raise exception 'Expected a unique exact-SKU enrichment'; end if;
  if not exists(select 1 from public.releases where style_key='XX-1234' and retail_price_cents=19500 and stockx_image_url is not null)
    or exists(select 1 from public.releases where style_key='XX-1235' and stockx_image_url is not null) then
    raise exception 'StockX matched the wrong style code';
  end if;
end;
$$;
rollback;
