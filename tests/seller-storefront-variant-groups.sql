-- Run only on a disposable database with marketplace migrations applied.
begin;
insert into auth.users(id) values (md5('seller-group-fixture')::uuid);

set local role service_role;
update public.marketplace_profiles set seller_verified=true where id=md5('seller-group-fixture')::uuid;
select public.create_seller_inventory_variants(md5('seller-group-fixture')::uuid,
  '{"brand":"Jordan","model_name":"Grouped fixture","style_code_sku":"FIX-V","size_system":"US","main_color":"Black","condition":"Deadstock","box_status":"OG All","description":"Synthetic","photo_urls":["/fixture.webp"]}',
  '[{"footwear_sizing":"mens","size_system":"US","us_size":9,"price_cents":7000,"available_units":0},{"footwear_sizing":"mens","size_system":"US","us_size":10,"price_cents":12000,"available_units":2},{"footwear_sizing":"mens","size_system":"US","us_size":11,"price_cents":11000,"available_units":1},{"footwear_sizing":"womens","size_system":"US","us_size":11,"price_cents":9000,"available_units":1}]');
insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status)
values(md5('seller-group-single-fixture')::uuid,md5('seller-group-fixture')::uuid,'Jordan','Legacy fixture',9,
  array['/fixture.webp'],'buy_now',10000,'active');
reset role;

set local role anon;
do $$
declare
  fixture uuid:=md5('seller-group-fixture')::uuid;
  standalone uuid:=md5('seller-group-single-fixture')::uuid;
  expensive uuid;
  cheaper uuid;
begin
  select id into expensive from public.sneaker_listings where seller_id=fixture and model_name='Grouped fixture' and us_size=10;
  select id into cheaper from public.sneaker_listings where seller_id=fixture and model_name='Grouped fixture' and us_size=11 and footwear_sizing='womens';
  assert cheaper is not null and expensive is not null;
  assert (select array_agg(listing_id order by listing_id) from public.seller_storefront_grouped_listing_ids(fixture,null,24,0))
    = (select array_agg(item order by item) from unnest(array[cheaper,standalone]) as item),
    'One card per group and no cheaper out-of-stock sizes';
  assert (select array_agg(listing_id) from public.seller_storefront_grouped_listing_ids(fixture,expensive,24,0))=array[standalone],
    'Any deep-linked size excludes the whole featured group';
  assert (select count(*) from public.seller_storefront_grouped_listing_ids(fixture,null,1,1))=1,
    'Pagination operates on products not size rows';
  assert not has_function_privilege('public.get_listing_variant_options(uuid)','execute'),
    'Public caller goes through a controlled read endpoint';
end $$;
reset role;
rollback;
