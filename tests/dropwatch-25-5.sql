begin;
set local role service_role;
do $$
declare today date:=(now() at time zone 'America/New_York')::date;
declare auto_id uuid;
declare review_id uuid;
declare img text:='https://images.stockx.com/images/month-25-5.png';
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
    select 'Nike','Monthly slot '||i,'MS-'||i,today,true from generate_series(100,131) i;
  select target_id into auto_id from public.dropwatch_current_month_slots() where slot_number=25;
  select target_id into review_id from public.dropwatch_current_month_slots() where slot_number=26;
  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
    select r.brand_key,regexp_replace(r.style_key,'[^A-Z0-9]','','g'),r.model_name,jsonb_build_object('stockx_photo_candidate_url',img)
    from public.releases r where r.id in (auto_id,review_id);
  if public.dropwatch_autopublish_month_stockx_photos()<>1 then raise exception 'First 25 automatic tier failed'; end if;
  if not exists(select 1 from public.releases where id=auto_id and stockx_image_url=img)
    or exists(select 1 from public.releases where id=review_id and stockx_image_url is not null) then
    raise exception 'Automatic approval affected the review tier';
  end if;
  update public.releases set stockx_image_url=null where id=auto_id;
  if public.dropwatch_publish_review_tier_photos(jsonb_build_array(
    jsonb_build_object('target_id',auto_id,'kind','stockx','photo_url',img),
    jsonb_build_object('target_id',review_id,'kind','stockx','photo_url',img)))<>1 then
    raise exception 'Only the review tier may use the five-slot button';
  end if;
  if exists(select 1 from public.releases where id=auto_id and stockx_image_url is not null)
    or not exists(select 1 from public.releases where id=review_id and stockx_image_url=img) then
    raise exception 'Review tier boundary was not enforced';
  end if;
end;
$$;
rollback;
