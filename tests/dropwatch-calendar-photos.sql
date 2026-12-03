begin;

do $$
begin
  if has_table_privilege('anon','public.dropwatch_rss_photo_candidates','select') or
     has_table_privilege('authenticated','public.dropwatch_rss_photo_candidates','select') or
     has_function_privilege('authenticated','public.dropwatch_review_rss_photo(uuid,text,text)','execute') then
    raise exception 'Unapproved candidates or approval RPC are public';
  end if;
end;
$$;

set local role service_role;
insert into public.dropwatch_social_settings(id,webhook_url,webhook_host,enabled)
values(true,'https://test.app.n8n.cloud/webhook/test','test.app.n8n.cloud',true)
on conflict(id) do update set enabled=true;

select public.dropwatch_import_approved('[{"brand":"Jordan","model_name":"Archive Fixture","style_code_sku":"CAL-001","release_date":"2000-08-10","source_url":"https://www.nike.com/launch","revision":1}]'::jsonb);

do $$
declare test_id uuid;
begin
  select id into strict test_id from public.releases where style_key='CAL-001' and published and calendar_archive;
  if exists(select 1 from public.dropwatch_social_outbox where release_id=test_id) then
    raise exception 'Historical import was queued for social media';
  end if;
  insert into public.dropwatch_rss_photo_candidates(release_id,brand_key,style_key,image_url,article_url,publisher)
  values(test_id,'jordan','CAL-001','https://sneakernews.com/wp-content/uploads/example.jpg',
    'https://sneakernews.com/example','Sneaker News');
  if exists(select 1 from public.releases where id=test_id and image_url is not null) then
    raise exception 'Candidate was published without approval';
  end if;
  if public.dropwatch_review_rss_photo(test_id,'https://wrong.example/example.jpg','https://sneakernews.com/example') then
    raise exception 'Stale approval succeeded';
  end if;
  if not public.dropwatch_review_rss_photo(test_id,'https://sneakernews.com/wp-content/uploads/example.jpg','https://sneakernews.com/example') then
    raise exception 'Explicit approval failed';
  end if;
  if not exists(select 1 from public.releases where id=test_id and image_url is not null) then
    raise exception 'Explicit approval not stored';
  end if;
  update public.releases set style_code_sku='CAL-002' where id=test_id;
  if exists(select 1 from public.releases where id=test_id and image_url is not null) then
    raise exception 'Reidentified shoe retained previous photo';
  end if;
  if public.dropwatch_review_rss_photo(test_id,'https://sneakernews.com/wp-content/uploads/example.jpg','https://sneakernews.com/example') then
    raise exception 'Unrelated shoe accepted approved candidate';
  end if;
end;
$$;

rollback;
