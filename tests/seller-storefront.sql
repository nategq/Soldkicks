-- Run only against a disposable database with the migrations applied.
begin;

insert into auth.users(id) select md5('live-capacity-fixture-'||n)::uuid from generate_series(1,51) n;
insert into public.page_views(session_id,path,source,viewed_at)
values
 (md5('visit-1')::uuid,'/sellers/'||md5('live-capacity-fixture-51')::uuid,'Direct',now()),
 (md5('visit-1')::uuid,'/sellers/'||md5('live-capacity-fixture-51')::uuid,'Direct',now()),
 (md5('visit-2')::uuid,'/sellers/'||md5('live-capacity-fixture-51')::uuid,'Direct',now()),
 (md5('visit-3')::uuid,'/sellers/'||md5('live-capacity-fixture-51')::uuid,'Direct',now()-interval '31 days'),
 (md5('visit-4')::uuid,'/sellers/'||md5('live-capacity-fixture-50')::uuid,'Direct',now());

insert into public.orders(buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at,stripe_session_id,status,payment_livemode)
values
 (md5('live-capacity-fixture-2')::uuid,md5('live-capacity-fixture-51')::uuid,12000,840,'acct_fixture',now(),'cs_live_counted','paid',true),
 (md5('live-capacity-fixture-2')::uuid,md5('live-capacity-fixture-51')::uuid,12000,840,'acct_fixture',now(),'cs_test_ignored','paid',false),
 (md5('live-capacity-fixture-2')::uuid,md5('live-capacity-fixture-50')::uuid,12000,840,'acct_fixture',now(),'cs_live_other','paid',true),
 (md5('live-capacity-fixture-2')::uuid,md5('live-capacity-fixture-51')::uuid,12000,840,'acct_fixture',now(),'cs_live_refunded','paid',true);
insert into public.refund_cases(order_id,reason,details,status)
select id,'Never arrived','Synthetic full refund','Refunded' from public.orders where stripe_session_id='cs_live_refunded';

set local role service_role;
do $$
declare
  last_seller uuid:=md5('live-capacity-fixture-51')::uuid;
begin
  update public.marketplace_profiles set store_name='Fixture kicks',store_tagline='Shop slogan',
    store_accent='plum',store_banner_path=id::text||'/storefront/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp'
    where id=last_seller;
  begin
    update public.marketplace_profiles set store_banner_path=md5('wrong seller')::uuid::text||
      '/storefront/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp' where id=last_seller;
    raise exception 'Other seller banner path accepted';
  exception when check_violation then null;
  end;
end
$$;
reset role;

set local role anon;
do $$
begin
  assert (select store_name from public.marketplace_profiles where id=md5('live-capacity-fixture-51')::uuid)='Fixture kicks';
  assert not has_function_privilege('public.my_storefront_stats()','execute');
end
$$;
reset role;
select set_config('request.jwt.claim.sub',md5('live-capacity-fixture-51')::uuid::text,true);
set local role authenticated;
do $$
begin
  assert not has_column_privilege('public.marketplace_profiles','store_name','update');
  assert not has_table_privilege('public.page_views','select');
  assert (select visiting_sessions from public.my_storefront_stats())=2,
    'Only distinct recent sessions for this seller count';
  assert (select paid_sales from public.my_storefront_stats())=1,
    'Exclude other stores and sandbox orders';
end
$$;
reset role;
rollback;
