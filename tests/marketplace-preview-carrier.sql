-- Disposable fixtures only. Do not run this test in the live database.
begin;
insert into auth.users(id) values(md5('carrier-owner')::uuid),(md5('carrier-buyer')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_carrierfixture' where id=md5('carrier-owner')::uuid;
insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status)
values (md5('carrier-item-one')::uuid,md5('carrier-owner')::uuid,'Jordan','Carrier sample A',9,array['/fixture.webp'],'buy_now',10000,'active'),
       (md5('carrier-item-two')::uuid,md5('carrier-owner')::uuid,'Jordan','Carrier sample B',9,array['/fixture.webp'],'buy_now',10000,'active');
set local role service_role;
do $$
declare buyer uuid:=md5('carrier-buyer')::uuid;
declare sandbox_order public.orders;
declare live_order public.orders;
declare literal_scan timestamptz;
declare track text:='1Z1234567890123456';
begin
  sandbox_order:=public.reserve_market_checkout(buyer,md5('carrier-item-one')::uuid,null,false,false);
  live_order:=public.reserve_market_checkout(buyer,md5('carrier-item-two')::uuid,null,true,false);
  literal_scan:=clock_timestamp();
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','e1',sandbox_order.id,'UPS',track,'accepted',literal_scan)='not_bound';
  update public.orders set status='shipped',shipped_at=clock_timestamp(),payment_livemode=false,
    stripe_session_id='cs_test_actualfixture',shipping_carrier='UPS',tracking_number=track where id=sandbox_order.id;
  update public.orders set status='shipped',shipped_at=clock_timestamp(),payment_livemode=true,
    stripe_session_id='cs_live_actualfixture',shipping_carrier='UPS',tracking_number=track where id=live_order.id;
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','e1',live_order.id,'UPS',track,'accepted',literal_scan)='not_bound';
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','e1',sandbox_order.id,'UPS','1Z9999999999999999','accepted',literal_scan)='not_bound';
  insert into public.marketplace_preview_allocations(order_id,charge_id,platform_account,snapshot)
    values(sandbox_order.id,'ch_carrierfixture','acct_platformfixture','{"transfers":[{"role":"seller","amountCents":9300}]}');
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','early-delivery',sandbox_order.id,'UPS',track,'delivered',literal_scan)='accepted';
  assert exists(select 1 from public.marketplace_preview_carrier_release_state(sandbox_order.id,'fixture-provider')
    where accepted_at is null and delivered_at=literal_scan and not has_carrier_exception);
  assert not exists(select 1 from public.marketplace_preview_carrier_candidates('fixture-provider','delivery-grace',clock_timestamp()+interval '1 minute'));
  assert not exists(select 1 from public.marketplace_preview_carrier_candidates('fixture-provider','accepted-scan',clock_timestamp()+interval '1 minute'));
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','e1',sandbox_order.id,'UPS',track,'accepted',literal_scan+interval '1 second')='accepted';
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','e1',sandbox_order.id,'UPS',track,'accepted',literal_scan+interval '1 second')='replay';
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','e1',sandbox_order.id,'UPS',track,'delivered',literal_scan)='conflict';
  assert exists(select 1 from public.marketplace_preview_carrier_release_state(sandbox_order.id,'fixture-provider')
    where accepted_at=literal_scan+interval '1 second' and delivered_at=literal_scan and not has_carrier_exception);
  assert exists(select 1 from public.marketplace_preview_carrier_candidates('fixture-provider','accepted-scan',clock_timestamp()+interval '1 minute'));
  assert not exists(select 1 from public.marketplace_preview_carrier_candidates('fixture-provider','delivery-grace',clock_timestamp()+interval '1 minute'));
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','e2',sandbox_order.id,'UPS',track,'delivered',literal_scan+interval '2 second')='accepted';
  assert not exists(select 1 from public.marketplace_preview_carrier_candidates('fixture-provider','delivery-grace',literal_scan+interval '1 second'));
  assert exists(select 1 from public.marketplace_preview_carrier_candidates('fixture-provider','delivery-grace',clock_timestamp()+interval '1 minute'));
  insert into public.refund_cases(order_id,reason,details) values(sandbox_order.id,'Never arrived','Synthetic complaint');
  assert exists(select 1 from public.marketplace_preview_carrier_release_state(sandbox_order.id,'fixture-provider') where has_refund_or_dispute);
  assert not exists(select 1 from public.marketplace_preview_carrier_candidates('fixture-provider','accepted-scan',clock_timestamp()+interval '1 minute'));
  update public.refund_cases set status='Declined' where order_id=sandbox_order.id;
  assert public.marketplace_preview_accept_carrier_event('fixture-provider','e3',sandbox_order.id,'UPS',track,'returned',literal_scan)='accepted';
  assert not exists(select 1 from public.marketplace_preview_carrier_candidates('fixture-provider','delivery-grace',clock_timestamp()+interval '1 minute'));
end
$$;
reset role;
do $$
begin
  assert not has_function_privilege('anon','public.marketplace_preview_accept_carrier_event(text,text,uuid,text,text,text,timestamptz)','execute');
  assert not has_function_privilege('authenticated','public.marketplace_preview_carrier_candidates(text,text,timestamptz)','execute');
end
$$;
rollback;
