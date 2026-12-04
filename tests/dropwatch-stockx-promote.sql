begin;
do $$
begin
  if has_function_privilege('anon','public.dropwatch_promote_stockx_releases()','execute') then
    raise exception 'Public role can promote cache';
  end if;
end;
$$;
set local role service_role;
do $$
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,status,source_url)
  values('Nike','Verified lineup','PX-123',current_date,true,'confirmed','https://www.nike.com/launch');
  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product) values
    ('nike','PX123','old version','{"brand":"Nike","model_name":"Old Version","style_code_sku":"PX 123","release_date":"2026-12-25","source_url":"https://stockx.com/existing"}'),
    ('nike','PX124','dated fixture','{"brand":"Nike","model_name":"Dated Fixture","style_code_sku":"PX-124","release_date":"2026-12-25","retail_price_cents":17500,"source_url":"https://stockx.com/fixture"}'),
    ('nike','STOCKX:id:missing','identity only','{"brand":"Nike","model_name":"Identity Only","source_url":"https://stockx.com/identity"}');
  if public.dropwatch_promote_stockx_releases()<>1 then raise exception 'Only the complete new record may publish'; end if;
  if public.dropwatch_promote_stockx_releases()<>0 then raise exception 'Replay was not idempotent'; end if;
  if not exists(select 1 from public.releases where style_key='PX-124' and status='rumored' and published
    and calendar_archive and retail_price_cents=17500) or exists(select 1 from public.releases where model_name in ('Old Version','Identity Only')) then
    raise exception 'Provider dates or identity were misrepresented';
  end if;
end;
$$;
rollback;
