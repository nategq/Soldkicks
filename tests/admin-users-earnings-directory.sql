begin;
insert into auth.users(id,email_confirmed_at) values
  (md5('de-seller')::uuid,now()),(md5('de-buyer')::uuid,now()),
  (md5('de-merchant')::uuid,now()),(md5('de-unverified')::uuid,null);
update public.marketplace_profiles set username='earnings_fixture_seller',seller_verified=true,
  stripe_account_id='acct_DirSeller',stripe_account_country='US'
where id=md5('de-seller')::uuid;
update public.marketplace_profiles set username='earnings_fixture_buyer' where id=md5('de-buyer')::uuid;
update public.marketplace_profiles set username='earnings_fixture_merchant' where id=md5('de-merchant')::uuid;

insert into public.sneaker_listings (id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,is_official)
select md5(f.key||'-listing')::uuid,md5(f.seller)::uuid,'Test',f.key,9,array['/fixture.webp'],'buy_now',10000,'active',f.official
from (values
 ('de-valid','de-seller',false),('de-autopay','de-seller',false),('de-full-refund','de-seller',false),
 ('de-review','de-seller',false),('de-test','de-seller',false),('de-unpaid','de-seller',false),
 ('de-live-conflict','de-seller',false),('de-unknown-mode','de-seller',false),('de-incomplete','de-seller',false),
 ('de-official','de-merchant',true),('de-official-no-detail','de-merchant',true)
) f(key,seller,official);

insert into public.orders(id,listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
  stripe_session_id,stripe_payment_intent_id,status,checkout_expires_at,is_official,payment_livemode,
  shipped_at,delivered_at,shipping_carrier,tracking_number)
select md5(f.key)::uuid,md5(f.key||'-listing')::uuid,md5('de-buyer')::uuid,md5(f.seller)::uuid,
  f.price,f.fee,case when f.official then '' else 'acct_DirSeller' end,
  f.session,f.intent,f.status,now()+interval '1 hour',f.official,f.mode,
  case when f.status in ('shipped','delivered') then now()-interval '1 day' end,
  case when f.status='delivered' then now() end,
  case when f.status in ('shipped','delivered') then 'UPS' end,
  case when f.status in ('shipped','delivered') then '1Z0000000000000000' end
from (values
 ('de-valid','de-seller',10000,700,'cs_live_DirValid',null,'delivered',false,null),
 ('de-autopay','de-seller',20000,1400,null,'pi_DirAuto','paid',false,true),
 ('de-full-refund','de-seller',5000,350,'cs_live_DirFull',null,'shipped',false,true),
 ('de-review','de-seller',8000,560,'cs_live_DirPendingRefund',null,'awaiting_shipment',false,true),
 ('de-test','de-seller',55000,3850,'cs_test_DirTest',null,'paid',false,false),
 ('de-unpaid','de-seller',2000,140,'cs_live_DirUnpaid',null,'pending',false,true),
 ('de-live-conflict','de-seller',2000,140,'cs_test_DirConflict',null,'paid',false,true),
 ('de-unknown-mode','de-seller',2000,140,null,'pi_DirUnknown','paid',false,null),
 ('de-incomplete','de-seller',3000,210,'cs_live_DirMissingRefund',null,'paid',false,true),
 ('de-official','de-merchant',12000,0,'cs_live_DirOfficial',null,'paid',true,true),
 ('de-official-no-detail','de-merchant',7000,0,'cs_live_DirOfficialNoDetail',null,'paid',true,true)
) f(key,seller,price,fee,session,intent,status,official,mode);

insert into public.refund_cases(order_id,reason,details,status,refund_id) values
  (md5('de-full-refund')::uuid,'Never arrived','Recorded full order refund','Refunded','re_DirFull'),
  (md5('de-review')::uuid,'Never arrived','Refund amount not reconciled','Processing','re_DirReview'),
  (md5('de-incomplete')::uuid,'Never arrived','Refund identifier missing','Refunded',null);
insert into public.official_order_details(order_id,wholesale_cents,shipping_cents,fulfillment_cents,payment_intent_id,refunded_cents)
values(md5('de-official')::uuid,8000,0,0,'pi_DirOfficial',2000);

set local role service_role;
do $$
declare
  buyer jsonb:=public.admin_users_earnings_directory('all',1,0,md5('de-buyer')::uuid)->'rows'->0;
  seller jsonb:=public.admin_users_earnings_directory('all',1,0,md5('de-seller')::uuid)->'rows'->0;
  merchant jsonb:=public.admin_users_earnings_directory('all',1,0,md5('de-merchant')::uuid)->'rows'->0;
  unverified jsonb:=public.admin_users_earnings_directory('all',1,0,md5('de-unverified')::uuid)->'rows'->0;
begin
  assert buyer @> '{"buyer_gross_cents":65000,"buyer_spend_cents":40000,"buyer_incomplete":3,"buyer_orders":7,"account_verified":true,"buyer_role":true,"seller_role":false}';
  assert seller @> '{"seller_gross_cents":46000,"seller_proceeds_cents":27900,"platform_fee_cents":2100,"seller_orders":5,"seller_incomplete":2,"seller_verified":true,"payout_status":"linked-verified"}';
  assert merchant @> '{"seller_gross_cents":0,"seller_proceeds_cents":0,"platform_fee_cents":0}';
  assert unverified @> '{"account_verified":false,"buyer_spend_cents":0,"payout_status":"not-linked"}';
  assert public.admin_users_earnings_directory('buyers',1,0)->'rows'->0->>'username'='earnings_fixture_buyer';
  assert public.admin_users_earnings_directory('sellers',1,0)->'rows'->0->>'username'='earnings_fixture_seller';
  assert jsonb_array_length(public.admin_users_earnings_directory('buyers',1,1)->'rows')=1;
  assert not buyer ?| array['shipping','buyer_email','email','stripe_account_id','refund_id'];
end $$;
reset role;
do $$
begin
  assert not has_table_privilege('anon','public.admin_directory_paid_orders','select');
  assert not has_table_privilege('authenticated','public.admin_directory_paid_orders','select');
  assert not has_function_privilege('anon','public.admin_users_earnings_directory(text,integer,integer,uuid)','execute');
  assert not has_function_privilege('authenticated','public.admin_users_earnings_directory(text,integer,integer,uuid)','execute');
end $$;
rollback;
