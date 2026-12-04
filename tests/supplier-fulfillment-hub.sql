-- Disposable database only: no real payers, supplier credentials, or addresses.
begin;
alter table public.sneaker_listings add column if not exists retail_price_cents integer;
insert into auth.users(id) values
  (md5('hub-seller')::uuid),(md5('hub-official')::uuid),(md5('hub-buyer')::uuid),(md5('hub-stranger')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_hubfixture'
where id=md5('hub-seller')::uuid;

set local role service_role;
do $$
declare
  seller constant uuid:=md5('hub-seller')::uuid;
  platform constant uuid:=md5('hub-official')::uuid;
  buyer constant uuid:=md5('hub-buyer')::uuid;
  stranger constant uuid:=md5('hub-stranger')::uuid;
  product jsonb:='{"brand":"Jordan","model_name":"Supplier fixture","style_code_sku":"DS-01","us_size":10,"size_system":"US","main_color":"Blue","condition":"Deadstock","box_status":"OG All","price_cents":20000,"photo_urls":["/fixture.webp"]}';
  supply jsonb:='{"supplier_name":"Private supplier","supplier_url":"https://supplier.example/f","supplier_sku":"PRIVATE-01","supplier_cost_cents":13000,"shipping_min_days":3,"shipping_max_days":7}';
  stock jsonb:='{"reference":"Fixture","shipping":0,"fulfillment":0,"units":1,"enabled":true}';
  address jsonb:='{"name":"Synthetic Buyer","address":{"line1":"Fixture","country":"US"}}';
  ship text:='1Z9999999999999999';
  platform_order public.orders;
  independent_order public.orders;
  sample_order public.orders;
begin
  platform_order:=public.reserve_official_live_checkout(buyer,public.soldkicks_create_official_dropship(platform,product,stock,supply));
  independent_order:=public.reserve_market_checkout(buyer,public.soldkicks_create_dropship_listing(seller,product,supply),null,true,false);
  sample_order:=public.reserve_market_checkout(buyer,public.soldkicks_create_dropship_listing(seller,product,supply),null,false,false);
  assert not exists(select 1 from public.supplier_hub_orders(platform,true));
  update public.orders set stripe_session_id='cs_live_hubofficial' where id=platform_order.id;
  assert public.complete_official_checkout(platform_order.id,'cs_live_hubofficial',20000,address,null,null,'pi_hubofficial',true,300,0);
  update public.orders set status='awaiting_shipment', shipping=address,
    stripe_session_id=case when payment_livemode then 'cs_live_hubindependent' else 'cs_test_hubsandbox' end
  where id in (independent_order.id,sample_order.id);

  assert exists(select 1 from public.supplier_hub_orders(platform,true) where id=platform_order.id and shipping is null and can_export);
  assert not exists(select 1 from public.supplier_hub_orders(buyer,false));
  assert not exists(select 1 from public.supplier_hub_orders(stranger,false));
  assert (select count(*) from public.supplier_hub_orders(seller,false))=1;
  assert exists(select 1 from public.supplier_hub_orders(platform,true,platform_order.id) where shipping=address and shipping_name='Synthetic Buyer');
  assert not exists(select 1 from public.supplier_hub_orders(seller,false,platform_order.id));
  assert not exists(select 1 from public.supplier_hub_orders(seller,false,sample_order.id));
  insert into public.refund_cases(order_id,reason,details) values(independent_order.id,'Never arrived','Synthetic claim');
  assert not exists(select 1 from public.supplier_hub_orders(seller,false,independent_order.id));
  assert not public.supplier_hub_accept_tracking(seller,false,independent_order.id,'vendor','UPS',ship);
  update public.refund_cases set status='Declined' where order_id=independent_order.id;
  assert not public.supplier_hub_accept_tracking(buyer,false,independent_order.id,'vendor','UPS',ship);
  assert not public.supplier_hub_accept_tracking(seller,false,sample_order.id,'vendor','UPS',ship);
  assert public.supplier_hub_accept_tracking(seller,false,independent_order.id,'vendor','UPS',ship);
  assert public.supplier_hub_accept_tracking(platform,true,platform_order.id,'vendor','UPS',ship);
  assert public.supplier_hub_accept_tracking(platform,true,platform_order.id,'vendor','UPS',ship);
  assert not public.supplier_hub_accept_tracking(platform,true,platform_order.id,'another','UPS',ship);
  assert not public.supplier_hub_accept_tracking(platform,true,platform_order.id,'vendor','UPS','1Z0000000000000000');
  assert (select tracking_number from public.orders where id=platform_order.id)=ship;
  assert not exists(select 1 from public.supplier_hub_orders(platform,true,platform_order.id));
  assert exists(select 1 from public.supplier_hub_orders(platform,true) where id=platform_order.id and not can_export and shipping is null);
end $$;
reset role;

do $$
begin
  assert not has_function_privilege('anon','public.supplier_hub_orders(uuid,boolean,uuid)','execute');
  assert not has_function_privilege('authenticated','public.supplier_hub_accept_tracking(uuid,boolean,uuid,text,text,text)','execute');
end $$;
rollback;
