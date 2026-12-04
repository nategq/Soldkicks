-- Disposable database only. This test is rolled back.
begin;
insert into auth.users(id) values (md5('hub-owner')::uuid),(md5('hub-seller')::uuid),(md5('hub-buyer')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_fixture_seller' where id=md5('hub-seller')::uuid;
set local role authenticated;
do $$
begin
  assert not has_table_privilege('public.supplier_catalog_items','select');
  assert not has_table_privilege('public.supplier_catalog_connections','select');
  assert not has_function_privilege('public.soldkicks_import_supplier_item(uuid,text,uuid,integer,integer)','execute');
end $$;
set local role service_role;
do $$
declare
  owner_id uuid:=md5('hub-owner')::uuid;
  seller_id uuid:=md5('hub-seller')::uuid;
  buyer_id uuid:=md5('hub-buyer')::uuid;
  source uuid;
  catalog_item uuid;
  official_supplier uuid;
  admin_listing uuid;
  seller_listing uuid;
  reserved public.orders;
  variants jsonb:='[{"source_id":"sku-xl","title":"Test shirt","category":"streetwear","brand":"Test brand","sku":"TEE-X","size":"XL","photos":["https://images.acme.com/test.png"],"cost_cents":1000,"retail_cents":2300,"shipping_cents":350,"shipping_min_days":2,"shipping_max_days":8,"stock":4}]';
begin
  insert into public.supplier_catalog_connections(owner_id,scope,provider,name) values(owner_id,'official','csv','Test catalog') returning id into source;
  assert public.soldkicks_save_supplier_catalog(source,variants)=1;
  select id into catalog_item from public.supplier_catalog_items where connection_id=source;
  begin
    perform public.soldkicks_import_supplier_item(seller_id,'seller',catalog_item,2000,1);
    raise check_violation using message='Unshared wholesale item import allowed';
  exception when raise_exception then null;
  end;
  official_supplier:=public.set_official_supplier(null,'Fixture supplier','Fixture contact',true,true);
  update public.supplier_catalog_connections set shared=true,official_supplier_id=official_supplier where id=source;
  begin
    perform public.soldkicks_import_supplier_item(owner_id,'official',catalog_item,2000,5);
    raise check_violation using message='Oversold known source stock';
  exception when raise_exception then null;
  end;
  admin_listing:=public.soldkicks_import_supplier_item(owner_id,'official',catalog_item,2000,3);
  assert public.soldkicks_import_supplier_item(owner_id,'official',catalog_item,2000,3)=admin_listing;
  assert exists(select 1 from public.sneaker_listings l where l.id=admin_listing and l.seller_id=owner_id and is_official and is_dropship and product_category='streetwear' and apparel_size='XL');
  assert exists(select 1 from public.official_inventory where listing_id=admin_listing and available_units=3 and shipping_cents=350);
  seller_listing:=public.soldkicks_import_supplier_item(seller_id,'seller',catalog_item,2300,1);
  assert exists(select 1 from public.sneaker_listings l where l.id=seller_listing and l.seller_id=md5('hub-seller')::uuid and not is_official and is_dropship and product_category='streetwear' and apparel_size='XL');
  reserved:=public.reserve_official_live_checkout(buyer_id,admin_listing);
  assert reserved.is_official and reserved.payment_livemode and reserved.fee_cents=0;
  reserved:=public.reserve_market_checkout(buyer_id,seller_listing,null,false,false);
  assert not reserved.is_official and not reserved.payment_livemode and reserved.fee_cents=161;
  assert (select supplier_shipping_cents from soldkicks_fulfillment_private.order_suppliers where order_id=reserved.id)=350;
end $$;
reset role;
rollback;
