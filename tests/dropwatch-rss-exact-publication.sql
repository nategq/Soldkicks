-- Run only against disposable PostgreSQL after installing the new migration.
begin;
do $$
begin
  if has_function_privilege('anon','public.dropwatch_auto_rss_exact_photos(jsonb,text[])','EXECUTE')
    or has_function_privilege('authenticated','public.dropwatch_auto_rss_exact_photos(jsonb,text[])','EXECUTE') then
    raise exception 'Unexpected public publication access';
  end if;
end;
$$;

set local role service_role;
do $$
declare today date:=(now() at time zone 'America/New_York')::date;
declare first_target uuid;
declare review_target uuid;
declare eligible record;
declare reviews record;
declare image text:='https://sneakernews.com/images/exact-style.jpg';
declare article text:='https://sneakernews.com/exact-story/';
declare claimed jsonb;
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published,calendar_archive)
    select 'Nike','RSS slot test '||i,'RSS-'||i,today,true,true from generate_series(100,132) i;
  select target_id into first_target from public.dropwatch_current_month_slots() where slot_number=25;
  select target_id into review_target from public.dropwatch_current_month_slots() where slot_number=26;
  select * into eligible from public.releases where id=first_target;
  select * into reviews from public.releases where id=review_target;
  insert into public.dropwatch_rss_photo_candidates(release_id,brand_key,style_key,image_url,article_url,publisher)
    values(first_target,eligible.brand_key,eligible.style_key,image,article,'Sneaker News'),
          (review_target,reviews.brand_key,reviews.style_key,image,article,'Sneaker News');
  claimed=jsonb_build_array(jsonb_build_object('release_id',first_target,'image_url',image,'article_url',article,'publisher','Sneaker News'),
    jsonb_build_object('release_id',review_target,'image_url',image,'article_url',article,'publisher','Sneaker News'));
  if public.dropwatch_auto_rss_exact_photos(claimed,ARRAY['Nice Kicks'])<>0 then raise exception 'Unlicensed publisher was published'; end if;
  update public.dropwatch_rss_photo_candidates set image_url='https://sneakernews.com/images/replaced.jpg' where release_id=first_target;
  if public.dropwatch_auto_rss_exact_photos(claimed,ARRAY['Sneaker News'])<>0 then raise exception 'Stale evidence or review tier was published'; end if;
  update public.dropwatch_rss_photo_candidates set image_url=image where release_id=first_target;
  if public.dropwatch_auto_rss_exact_photos(claimed,ARRAY['Sneaker News'])<>1 then raise exception 'Exact eligible candidate was not published'; end if;
  if not exists(select 1 from public.releases where id=first_target and rss_auto_image_url=image)
    or exists(select 1 from public.releases where id=review_target and rss_auto_image_url is not null)
    then raise exception 'Incorrect final release state'; end if;
end;
$$;
rollback;
