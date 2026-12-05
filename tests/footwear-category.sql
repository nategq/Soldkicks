-- Disposable or explicitly isolated Sandbox Postgres only.
begin;
insert into auth.users(id) values(md5('category-owner')::uuid),(md5('category-buyer')::uuid),(md5('category-seller')::uuid);
update public.marketplace_profiles set seller_verified=true where id=md5('category-seller')::uuid;
set local role service_role;
do $$
declare
  p_owner uuid:=md5('category-owner')::uuid;
  p_buyer uuid:=md5('category-buyer')::uuid;
  p_seller uuid:=md5('category-seller')::uuid;
  base jsonb:='{"brand":"Jordan","model_name":"Category dummy","style_code_sku":"CATEGORY-QA","us_size":5,"size_system":"US","condition":"Deadstock","box_status":"Not specified","price_cents":5000,"photo_urls":["https://example.test/category.jpg"]}';
  kids_rows jsonb:='[{"size_system":"US","us_size":5,"price_cents":5000,"available_units":2},{"size_system":"US","us_size":6,"price_cents":5500,"available_units":1}]';
  adult_rows jsonb:='[{"size_system":"US","us_size":8,"footwear_sizing":"mens","price_cents":5000,"available_units":2}]';
  child uuid;
  adult uuid;
  purchased public.orders;
begin
  assert public.infer_footwear_category('Air Jordan (GS)', 'mens')='kids';
  assert public.infer_footwear_category('Air Jordan (W)', null)='women';
  assert public.infer_footwear_category('Air Jordan', null) is null;
  assert public.footwear_category_matches('unisex','men') and public.footwear_category_matches('unisex','women');
  assert not public.footwear_category_matches(null,'women') and not public.footwear_category_matches('kids','men');
  adult:=public.create_seller_inventory_variants(p_seller,base||'{"footwear_category":"unisex"}',adult_rows);
  assert (select l.footwear_category from public.sneaker_listings l where id=adult)='unisex';
  assert exists(select from public.seller_storefront_grouped_listing_ids(p_seller,null,10,0,'women') where listing_id=adult);
  assert not exists(select from public.seller_storefront_grouped_listing_ids(p_seller,null,10,0,'kids') where listing_id=adult);
  child:=public.save_official_inventory_variants(p_owner,base||'{"footwear_category":"kids"}',kids_rows,0,0,0,'Synthetic',true);
  assert exists(select from public.official_storefront_grouped_listing_ids(null,10,0,'kids') where listing_id=child);
  assert not exists(select from public.official_storefront_grouped_listing_ids(null,10,0,'women') where listing_id=child);
  assert (select count(*) from public.get_listing_variant_options(child) where footwear_category='kids' and footwear_sizing is null)=2;
  assert public.home_sneakers(true,10,0) @> '[{"footwear_category":"kids"}]';
  assert public.marketplace_rotated_items('sneakers','all','CATEGORY-QA',10,0) @> '[{"footwear_category":"unisex"}]';
  purchased:=public.reserve_official_live_checkout(p_buyer,child,1);
  assert purchased.sneaker_footwear_category='kids';
  begin
    update public.orders set sneaker_footwear_category='women' where id=purchased.id;
    raise check_violation using message='Category snapshot unexpectedly editable';
  exception when raise_exception then null;
  end;
end $$;
reset role;
rollback;
