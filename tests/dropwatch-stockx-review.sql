begin;
do $$
begin
  if has_function_privilege('authenticated','public.dropwatch_approve_stockx_photo(uuid,text)','execute') or
     has_function_privilege('anon','public.dropwatch_list_stockx_photo_reviews()','execute') then
    raise exception 'Private review action exposed';
  end if;
end;
$$;
set local role service_role;
do $$
declare target uuid;
declare image text := 'https://images.stockx.com/images/fixture.jpg?fm=webp';
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
    values('Jordan','Review fixture','RE-123',current_date,true) returning id into target;
  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
    values('jordan','RE123','review fixture',jsonb_build_object('stockx_photo_candidate_url',image));
  if not exists(select 1 from public.dropwatch_list_stockx_photo_reviews() where target_id=target and not approved) then
    raise exception 'Pending record missing';
  end if;
  if public.dropwatch_approve_stockx_photo(target,replace(image,'fixture','invalid')) then raise exception 'Stale URL approved'; end if;
  if not public.dropwatch_approve_stockx_photo(target,image) then raise exception 'Valid URL not approved'; end if;
  if not exists(select 1 from public.releases where id=target and stockx_image_url=image) then raise exception 'No public image row'; end if;
  if not public.dropwatch_remove_stockx_photo(target) then raise exception 'Approved candidate was not removed'; end if;
end;
$$;
rollback;
