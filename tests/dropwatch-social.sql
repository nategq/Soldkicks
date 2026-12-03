-- Runs only in the disposable CI database.
\set ON_ERROR_STOP on
begin;
do $$
declare a uuid; b uuid; v uuid:=gen_random_uuid(); first_job uuid; n integer;
begin
  if has_table_privilege('anon','public.dropwatch_social_settings','select')
    or has_table_privilege('authenticated','public.dropwatch_social_outbox','select')
    or has_function_privilege('authenticated','public.dropwatch_social_claim()','execute')
    or has_function_privilege('anon','public.dropwatch_social_manual(uuid)','execute')
  then raise exception 'Social queue is accessible to a public role'; end if;

  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
  values('Fixture Brand','Offline fixture','SOCIAL-OFF',current_date,true) returning id into a;
  if exists(select 1 from public.dropwatch_social_outbox where release_id=a) then raise exception 'Disabled webhook queued'; end if;

  insert into public.dropwatch_social_settings(id,webhook_url,webhook_host,enabled,destination_version)
  values(true,'https://test.app.n8n.cloud/webhook/fixture','test.app.n8n.cloud',true,v);
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,featured)
  values('Fixture Brand','Feature and publish','SOCIAL-ON',current_date,true,true) returning id into b;
  select count(*) into n from public.dropwatch_social_outbox where release_id=b and kind='published';
  if n<>1 or (select count(*) from public.dropwatch_social_outbox where release_id=b)<>1 then
    raise exception 'Publish plus feature did not create exactly one event';
  end if;
  update public.releases set featured=false where id=b;
  update public.releases set featured=true where id=b;
  update public.releases set featured=false where id=b;
  update public.releases set featured=true where id=b;
  if (select count(*) from public.dropwatch_social_outbox where release_id=b and kind='featured')<>1 then raise exception 'Feature dedupe failed'; end if;
  if public.dropwatch_social_manual(b)<>'queued' or public.dropwatch_social_manual(b)<>'queued' then raise exception 'Manual send failed'; end if;
  if (select count(*) from public.dropwatch_social_outbox where release_id=b and kind='manual')<>1 then raise exception 'Manual dedupe failed'; end if;
  select id into first_job from public.dropwatch_social_claim() limit 1;
  if first_job is null or exists(select 1 from public.dropwatch_social_claim()) then raise exception 'Claim did not lease events'; end if;
  update public.dropwatch_social_outbox set next_at=now()-interval '1 minute' where id=first_job;
  update public.dropwatch_social_settings set destination_version=gen_random_uuid() where id;
  if exists(select 1 from public.dropwatch_social_claim()) then raise exception 'Old jobs leaked to a new destination'; end if;
  update public.releases set published=false where id=b;
  if public.dropwatch_social_manual(b)<>'invalid_release' then raise exception 'Draft send was allowed'; end if;
end;
$$;
rollback;
