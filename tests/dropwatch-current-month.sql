begin;
set local role service_role;
do $$
declare today date := (now() at time zone 'America/New_York')::date;
declare target uuid;
declare last_slot uuid;
declare first_slot uuid;
declare photo text:='https://images.stockx.com/images/pending-month.jpg';
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
    select 'New Balance','Slot '||i,'CM-'||i,today,true from generate_series(100,130) i;
  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
    values('Jordan','Next month','CM-999',(date_trunc('month',today)+interval '1 month')::date,true) returning id into target;
  if (select count(*) from public.dropwatch_current_month_slots())<>30 or
    exists(select 1 from public.dropwatch_current_month_slots() s where s.target_id=target) then
    raise exception 'Current month filtering or 30 slot count failed';
  end if;
  select target_id into first_slot from public.dropwatch_current_month_slots() where slot_number=15;
  select target_id into last_slot from public.dropwatch_current_month_slots() where slot_number=16;
  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
    select r.brand_key,regexp_replace(r.style_key,'[^A-Z0-9]','','g'),r.model_name,
      jsonb_build_object('stockx_photo_candidate_url',photo)
    from public.releases r where r.id in (first_slot,last_slot);
  if public.dropwatch_autopublish_month_stockx_photos()<>1 then
    raise exception 'Expected one authorized first-tier photo';
  end if;
  if not exists(select 1 from public.releases where id=first_slot and stockx_image_url=photo) 
    or exists(select 1 from public.releases where id=last_slot and stockx_image_url is not null) then
    raise exception 'Published beyond the automatic photo allowance';
  end if;
  if not exists(select 1 from public.dropwatch_dashboard_photo_queue() where target_id=last_slot) then
    raise exception 'Second tier photo not in private review queue';
  end if;
end;
$$;
rollback;
