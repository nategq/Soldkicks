-- Disposable database only. No real payment IDs or personal information.
begin;
insert into auth.users(id) values (md5('official-admin')::uuid),(md5('official-buyer')::uuid),(md5('official-second-buyer')::uuid);
insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status)
values(md5('ordinary-inventory')::uuid,md5('official-admin')::uuid,'Jordan','Independent fixture',9,
  array['/fixture.webp'],'buy_now',10000,'active');

set local role authenticated;
do $$
begin
  assert not has_function_privilege('public.reserve_official_live_checkout(uuid,uuid)','execute');
end $$;

set local role service_role;
do $$
declare
  owner_id uuid:=md5('official-admin')::uuid;
  buyer_id uuid:=md5('official-buyer')::uuid;
  second_buyer uuid:=md5('official-second-buyer')::uuid;
  supplier_id uuid;
  drop_id uuid;
  checkout public.orders;
  second_order public.orders;
  item jsonb:='{"brand":"Jordan","model_name":"Official fixture","us_size":9,"size_system":"US","condition":"Deadstock",
    "box_status":"OG All","price_cents":10000,"photo_urls":["/fixture.webp"]}';
  shipping jsonb:='{"address":{"line1":"Fixture","country":"US"}}';
begin
  begin
    perform public.reserve_official_live_checkout(buyer_id,md5('ordinary-inventory')::uuid);
    raise check_violation using message='Ordinary inventory must not get live Checkout';
  exception when raise_exception then null;
  end;
  supplier_id:=public.set_official_supplier(null,'Fixture Supplier','Fixture contact',true,true);
  drop_id:=public.soldkicks_create_official_dropship(owner_id,item,
    jsonb_build_object('approved_supplier',supplier_id,'reference','fixture','shipping',300,'fulfillment',200,'units',1,'enabled',true),
    '{"supplier_name":"Fixture Supplier","supplier_sku":"FIXTURE","supplier_cost_cents":2600,"shipping_min_days":5,"shipping_max_days":8}');
  begin
    perform public.reserve_official_live_checkout(owner_id,drop_id);
    raise check_violation using message='Owner checkout should be rejected';
  exception when raise_exception then null;
  end;
  checkout:=public.reserve_official_live_checkout(buyer_id,drop_id);
  assert checkout.is_official and checkout.is_dropship and checkout.payment_livemode and checkout.fee_cents=0 and checkout.stripe_account_id='';
  assert (public.reserve_official_live_checkout(buyer_id,drop_id)).id=checkout.id,'reuse pending order idempotently';
  begin
    perform public.reserve_official_live_checkout(second_buyer,drop_id);
    raise check_violation using message='Last unit was reserved twice';
  exception when raise_exception then null;
  end;
  update public.orders set checkout_expires_at=clock_timestamp()-interval '1 minute' where id=checkout.id;
  second_order:=public.reserve_official_live_checkout(second_buyer,drop_id);
  assert second_order.id<>checkout.id and (select status from public.orders where id=checkout.id)='expired';
  update public.orders set stripe_session_id='cs_live_fixture' where id=second_order.id;
  begin
    perform public.complete_official_checkout(second_order.id,'cs_test_fixture',10000,shipping,null,null,'pi_fixture',false,320,0);
    raise check_violation using message='Test event completed a live order';
  exception when raise_exception then null;
  end;
  assert public.complete_official_checkout(second_order.id,'cs_live_fixture',10000,shipping,null,null,'pi_fixture',true,320,0);
  assert not public.complete_official_checkout(second_order.id,'cs_live_fixture',10000,shipping,null,null,'pi_fixture',true,320,0);
  assert (select status from public.orders where id=second_order.id)='awaiting_shipment';
  assert (select available_units from public.official_inventory where listing_id=drop_id)=0;
  perform public.record_official_payment(second_order.id,'pi_fixture',320,10000);
  assert (select refunded_cents from public.official_order_details where order_id=second_order.id)=10000;
end $$;
reset role;
rollback;
