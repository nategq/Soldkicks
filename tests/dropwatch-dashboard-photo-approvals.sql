begin;
do $$
begin
  if has_function_privilege('anon','public.dropwatch_dashboard_photo_queue()','execute')
    or has_function_privilege('authenticated','public.dropwatch_publish_dashboard_photos(jsonb)','execute') then
    raise exception 'Private photo workflow exposed';
  end if;
end;
$$;
set local role service_role;
do $$
declare a uuid;
declare b uuid;
declare s text:='https://images.stockx.com/images/sample-dashboard.jpg';
declare r text:='https://sneakernews.com/example-dashboard.jpg';
declare selection jsonb;
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
    values('Jordan','Dashboard photo release','DASH-001',current_date,true) returning id into a;
  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
    values('Nike','Dashboard draft','DASH-002',current_date,false) returning id into b;
  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
    values('jordan','DASH001','dashboard photo release',jsonb_build_object('stockx_photo_candidate_url',s)),
      ('nike','DASH002','dashboard draft',jsonb_build_object('stockx_photo_candidate_url',s));
  insert into public.dropwatch_rss_photo_candidates(release_id,brand_key,style_key,image_url,article_url,publisher)
    values(a,'jordan','DASH-001',r,'https://sneakernews.com/post','Sneaker News');
  if public.dropwatch_publish_dashboard_photos(jsonb_build_array(jsonb_build_object('target_id',a,'kind','stockx','photo_url',s||'?wrong')))>0 then
    raise exception 'Changed asset approved';
  end if;
  selection:=jsonb_build_array(
    jsonb_build_object('target_id',a,'kind','stockx','photo_url',s),
    jsonb_build_object('target_id',a,'kind','rss','photo_url',r),
    jsonb_build_object('target_id',b,'kind','stockx','photo_url',s));
  if public.dropwatch_publish_dashboard_photos(selection)<>2 then raise exception 'Expected two photos on the published release only'; end if;
  if public.dropwatch_publish_dashboard_photos(selection)<>0 then raise exception 'Repeated approvals changed rows'; end if;
end;
$$;
set local role anon;
do $$
begin
  if not exists(select 1 from public.releases where style_key='DASH-001'
      and image_url like 'https://sneakernews.com/%' and stockx_image_url like 'https://images.stockx.com/%') then
    raise exception 'Approved photo metadata requires login';
  end if;
  if exists(select 1 from public.releases where style_key='DASH-002') then raise exception 'Draft made public'; end if;
end;
$$;
rollback;
