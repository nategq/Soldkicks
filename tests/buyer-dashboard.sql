-- Disposable database or explicitly verified SoldKicks Sandbox only. Leaves no rows.
begin;
insert into auth.users(id) select md5('buyer-dash-'||n)::uuid from generate_series(1,6) n;
update public.marketplace_profiles set seller_verified=true
where id in (md5('buyer-dash-2')::uuid,md5('buyer-dash-3')::uuid,md5('buyer-dash-4')::uuid,md5('buyer-dash-5')::uuid);
insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status)
values(md5('buyer-dash-listing')::uuid,md5('buyer-dash-2')::uuid,'Nike','Sandbox buyer fixture',9,array['/fixture.webp'],'buy_now',4500,'active'),
  (md5('buyer-dash-listing-pending')::uuid,md5('buyer-dash-2')::uuid,'Nike','Sandbox buyer fixture two',10,array['/fixture.webp'],'buy_now',7500,'active');
insert into public.orders(id,listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
 stripe_session_id,status,checkout_expires_at,is_official,payment_livemode)
values
 (md5('buyer-dash-paid')::uuid,md5('buyer-dash-listing')::uuid,md5('buyer-dash-1')::uuid,md5('buyer-dash-2')::uuid,
  4500,250,'acct_fixture','cs_test_BuyerDash','paid',now()+interval '1 hour',false,false),
 (md5('buyer-dash-pending')::uuid,md5('buyer-dash-listing-pending')::uuid,md5('buyer-dash-6')::uuid,md5('buyer-dash-2')::uuid,
  7500,250,'acct_fixture','cs_test_BuyerDashPending','pending',now()+interval '1 hour',false,false);

set local role authenticated;
select set_config('request.jwt.claim.sub',md5('buyer-dash-1')::uuid::text,true);
do $$
declare
  s1 uuid:=md5('buyer-dash-2')::uuid;
  s2 uuid:=md5('buyer-dash-3')::uuid;
  s3 uuid:=md5('buyer-dash-4')::uuid;
  s4 uuid:=md5('buyer-dash-5')::uuid;
begin
  assert public.my_buyer_total_spent(false)=4500;
  assert public.my_buyer_total_spent(true)=0;
  perform public.save_buyer_feed_preference('women',9.5,true);
  assert (select preferred_us_size from public.buyer_feed_preferences)=9.5;
  perform public.record_buyer_seller_visit(s1);
  perform public.record_buyer_seller_visit(s1);
  perform public.record_buyer_seller_visit(s2);
  perform public.record_buyer_seller_visit(s3);
  perform public.record_buyer_seller_visit(s4);
  assert (select count(*) from public.my_buyer_sellers(false))=3;
  assert (select view_count from public.buyer_seller_affinity where seller_id=s1)=1;
  assert public.set_buyer_seller_favorite(s1,true);
  assert public.set_buyer_seller_favorite(s1,true);
  assert (select count(*) from public.my_buyer_sellers(true))=1;
  begin
    perform public.save_buyer_feed_preference('kids',9.5,true);
    raise exception 'Invalid youth size accepted';
  exception when check_violation then null;
  end;
  perform public.save_buyer_feed_preference(null,null,false);
  perform public.record_buyer_seller_visit(s1);
  assert (select count(*) from public.my_buyer_sellers(false))=0;
  assert (select count(*) from public.my_buyer_sellers(true))=1;
  assert (select view_count from public.buyer_seller_affinity where seller_id=s1)=0;
  assert not has_table_privilege('authenticated','public.buyer_seller_affinity','update');
  assert not has_function_privilege('anon','public.record_buyer_seller_visit(uuid)','execute');
end
$$;

select set_config('request.jwt.claim.sub',md5('buyer-dash-6')::uuid::text,true);
do $$
begin
  assert public.my_buyer_total_spent(false)=0;
  assert (select count(*) from public.my_buyer_sellers(true))=0;
  assert (select count(*) from public.buyer_seller_affinity)=0;
  assert (select count(*) from public.buyer_feed_preferences)=0;
end
$$;
reset role;
rollback;
