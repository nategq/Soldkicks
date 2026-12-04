begin;
-- Real hosted installations already have this SmartScan field.
alter table public.sneaker_listings add column if not exists retail_price_cents integer;
insert into auth.users(id) values
  (md5('ds-seller')::uuid),(md5('ds-official')::uuid),(md5('ds-buyer')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_dsfixture'
where id=md5('ds-seller')::uuid;

set local role service_role;
do $$
declare
  seller uuid:=md5('ds-seller')::uuid;
  platform uuid:=md5('ds-official')::uuid;
  buyer uuid:=md5('ds-buyer')::uuid;
  item jsonb:='{"brand":"Jordan","model_name":"Supplier fixture","style_code_sku":"DS-01","us_size":10,"size_system":"US","main_color":"Blue","condition":"Deadstock","box_status":"OG All","price_cents":20000,"photo_urls":["/fixture.webp"]}';
  supply jsonb:='{"supplier_name":"Private supplier","supplier_url":"https://supplier.example/f","supplier_sku":"PRIVATE-01","supplier_cost_cents":13000,"shipping_min_days":3,"shipping_max_days":7}';
  stock jsonb:='{"reference":"Fixture","shipping":0,"fulfillment":0,"units":1,"enabled":true}';
  listing uuid;
  official_listing uuid;
  p2p public.orders;
  official public.orders;
  destinations integer;
begin
  listing:=public.soldkicks_create_dropship_listing(seller,item,supply);
  official_listing:=public.soldkicks_create_official_dropship(platform,item,stock,supply);
  p2p:=public.reserve_market_checkout(buyer,listing,null,false,false);
  official:=public.reserve_market_checkout(buyer,official_listing,null,false,true);
  assert p2p.is_dropship and not p2p.is_official and p2p.fee_cents=1400 and p2p.stripe_account_id='acct_dsfixture';
  assert official.is_dropship and official.is_official and official.fee_cents=0 and official.stripe_account_id='';
  select count(*) into destinations from soldkicks_fulfillment_private.order_suppliers
    where order_id in (p2p.id,official.id) and supplier_sku='PRIVATE-01' and shipping_min_days=3;
  assert destinations=2, 'Checkout must snapshot supplier metadata for both kinds of orders';
  update public.orders set status='awaiting_shipment',shipping='{"address":{"line1":"Fixture","country":"US"}}'
    where id in (p2p.id,official.id);
  assert not public.soldkicks_fulfill_dropship(p2p.id,buyer,false,'fixture','UPS','1Z9999999999999999');
  assert not public.soldkicks_fulfill_dropship(official.id,platform,false,'fixture','UPS','1Z9999999999999999');
  assert public.soldkicks_fulfill_dropship(p2p.id,seller,false,'fixture','UPS','1Z9999999999999999');
  assert public.soldkicks_fulfill_dropship(official.id,platform,true,'fixture','UPS','1Z9999999999999999');
  assert not public.soldkicks_fulfill_dropship(p2p.id,seller,false,'fixture','UPS','1Z9999999999999999');
  assert exists(select 1 from public.soldkicks_supplier_orders(seller,false,array[p2p.id]) where supplier_order_id='fixture');
  assert not exists(select 1 from public.soldkicks_supplier_orders(buyer,false,array[p2p.id]));
end $$;
reset role;

do $$
begin
  assert not has_schema_privilege('authenticated','soldkicks_fulfillment_private','usage');
  assert not has_schema_privilege('anon','soldkicks_fulfillment_private','usage');
  assert not has_function_privilege('authenticated','public.soldkicks_fulfill_dropship(uuid,uuid,boolean,text,text,text)','execute');
  assert not has_function_privilege('anon','public.soldkicks_supplier_orders(uuid,boolean,uuid[])','execute');
end $$;
rollback;
