begin;
insert into auth.users(id) values (md5('size-owner')::uuid),(md5('size-buyer')::uuid);
set local role service_role;
do $$
declare catalog uuid; row_id uuid; listing uuid; reservation public.orders;
begin
  insert into public.supplier_catalog_connections(owner_id,scope,provider,name)
    values(md5('size-owner')::uuid,'official','csv','Fixture catalog') returning id into catalog;
  perform public.soldkicks_save_supplier_catalog(catalog,'[
    {"source_id":"APP-1","title":"Fixture shirt","brand":"Fixture","category":"streetwear",
    "sku":"APP-1","size":"XL","photos":["https://example.org/product.png"],"cost_cents":1250,
    "retail_cents":4200,"shipping_cents":350,"shipping_min_days":2,"shipping_max_days":5,"stock":4}]');
  select id into row_id from public.supplier_catalog_items where connection_id=catalog;
  listing:=public.soldkicks_import_supplier_item(md5('size-owner')::uuid,'official',row_id,4200,2);
  assert public.home_sneakers(true,20,0) @> jsonb_build_array(jsonb_build_object('id',listing,'apparel_size','XL','product_category','streetwear'));
  reservation:=public.reserve_official_live_checkout(md5('size-buyer')::uuid,listing);
  assert reservation.listing_apparel_size='XL' and reservation.payment_livemode;
end $$;
reset role;
rollback;
