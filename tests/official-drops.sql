-- Run only in a disposable database after the SoldKicks schema and Official Drops migration.
begin;

insert into auth.users(id) select md5('seller'||n)::uuid from generate_series(1,46) n;
update public.marketplace_profiles p set seller_verified=true,stripe_account_id='acct_fixture_'||n
from generate_series(1,46) n where p.id=md5('seller'||n)::uuid;

insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,created_at)
select md5('listing-'||n||'-'||pair)::uuid,md5('seller'||n)::uuid,'Jordan','Fixture '||n||'-'||pair,
  9,array['/fixture.webp'],'buy_now',10000,'active',timestamp '2026-01-01' + make_interval(mins=>pair+n)
from generate_series(1,45) n cross join lateral generate_series(1,case when n=1 then 350 else 1 end) pair;

set local role anon;
do $$
declare page jsonb; later jsonb;
begin
  assert public.home_sneakers(true,20,0)='[]'::jsonb, 'empty official inventory';
  page:=public.home_sneakers(false,20,0);
  later:=public.home_sneakers(false,20,20);
  assert jsonb_array_length(page)=20 and jsonb_array_length(later)=20, 'pages have 20 sellers';
  assert (select count(distinct elem->>'seller_id') from jsonb_array_elements(page||later) elem)=40,
    'deduplication must happen before pagination';
  assert page->0->>'model_name'='Fixture 1-350', 'seller with hundreds of listings has one latest result';
  assert (select count(*) from public.sneaker_listings where seller_id=md5('seller1')::uuid and status='active')=350,
    'full store retains every sneaker';
  assert not has_table_privilege('public.official_suppliers','select');
  assert not has_table_privilege('public.official_inventory','select');
  assert not has_table_privilege('public.official_order_details','select');
end
$$;
reset role;

insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status)
values(md5('new')::uuid,md5('seller1')::uuid,'Jordan','Newest',9,array['/fixture.webp'],'buy_now',13333,'active');
do $$
begin
  assert public.home_sneakers(false,1)->0->>'model_name'='Newest','new inventory replaces card';
  update public.sneaker_listings set status='sold' where id=md5('new')::uuid;
  assert public.home_sneakers(false,1)->0->>'model_name'='Fixture 1-350','sold inventory falls back';
end
$$;

select set_config('request.jwt.claim.sub',md5('seller1')::uuid::text,true);
set local role authenticated;
do $$
begin
  assert not has_table_privilege('public.official_suppliers','select');
  assert not has_table_privilege('public.official_inventory','update');
  assert not has_table_privilege('public.official_order_details','select');
  assert not has_function_privilege('public.save_official_inventory(uuid,uuid,jsonb,uuid,text,integer,integer,integer,integer,boolean)','execute');
  assert not has_function_privilege('public.reserve_market_checkout(uuid,uuid,uuid,boolean,boolean)','execute');
  begin
    update public.sneaker_listings set is_official=true where id=md5('listing-1-350')::uuid;
    raise exception 'Seller was able to set official ownership';
  exception when insufficient_privilege then null;
  end;
end
$$;
reset role;

set local role service_role;
do $$
declare
  owner_id uuid:=md5('seller1')::uuid;
  buyer_id uuid:=md5('seller2')::uuid;
  second_buyer uuid:=md5('seller3')::uuid;
  third_buyer uuid:=md5('seller4')::uuid;
  supplier uuid;
  item jsonb:='{"brand":"Jordan","model_name":"Official fixture","us_size":9,"size_system":"US","condition":"Deadstock",
    "box_status":"OG All","price_cents":10000,"photo_urls":["/fixture.webp"]}'::jsonb;
  drop_id uuid;
  drop2_id uuid;
  purchase public.orders;
  another public.orders;
  shipping jsonb:='{"address":{"line1":"Fixture","country":"US"}}';
begin
  supplier:=public.set_official_supplier(null,'Fixture Supplier','Private fixture contact',false,true);
  begin
    perform public.save_official_inventory(owner_id,null,item,supplier,'Private fixture reference',2500,500,300,2,true);
    raise check_violation using message='Unapproved supplier accepted';
  exception when raise_exception then null;
  end;
  perform public.set_official_supplier(supplier,'Fixture Supplier','Private fixture contact',true,true);
  drop_id:=public.save_official_inventory(owner_id,null,item,supplier,'Private fixture reference',2500,500,300,2,true);
  drop2_id:=public.save_official_inventory(owner_id,md5('listing-1-349')::uuid,item,null,'Private fixture reference',2500,500,300,1,true);
  assert jsonb_array_length(public.home_sneakers(true,20))=2, 'multiple drops for one owner';
  assert not public.home_sneakers(false,200) @> jsonb_build_array(jsonb_build_object('id',drop_id)), 'official exclusion';

  purchase:=public.reserve_market_checkout(buyer_id,md5('listing-1-350')::uuid,null,false,false);
  assert purchase.fee_cents=700 and purchase.stripe_account_id='acct_fixture_1' and not purchase.is_official;
  perform public.complete_order_checkout(purchase.id,'cs_test_independent',10000,shipping,null,null);
  perform public.complete_order_checkout(purchase.id,'cs_test_independent',10000,shipping,null,null);
  assert (select status from public.sneaker_listings where id=purchase.listing_id)='sold';

  begin
    perform public.reserve_market_checkout(buyer_id,drop_id,null,false,false);
    raise check_violation using message='Checkout enabled without feature flag';
  exception when raise_exception then null;
  end;
  purchase:=public.reserve_market_checkout(buyer_id,drop_id,null,false,true);
  assert purchase.is_official and purchase.fee_cents=0 and purchase.stripe_account_id='' and not purchase.payment_livemode;
  assert (public.reserve_market_checkout(buyer_id,drop_id,null,false,true)).id=purchase.id, 'same buyer checkout retries';
  another:=public.reserve_market_checkout(second_buyer,drop_id,null,false,true);
  assert purchase.id<>another.id and (select available_units from public.official_inventory where listing_id=drop_id)=0;
  assert not public.home_sneakers(true,20) @> jsonb_build_array(jsonb_build_object('id',drop_id)), 'sold out hidden';
  begin
    perform public.reserve_market_checkout(third_buyer,drop_id,null,false,true);
    raise check_violation using message='Oversold';
  exception when raise_exception then null;
  end;
  update public.orders set status='expired' where id=another.id;
  update public.orders set status='expired' where id=another.id;
  assert (select available_units from public.official_inventory where listing_id=drop_id)=1, 'expiry restores exactly once';
  perform public.save_official_inventory(owner_id,drop_id,item,supplier,'Updated reference',4000,800,600,0,true);
  assert (select wholesale_cents from public.official_order_details where order_id=purchase.id)=2500, 'immutable order costs';
  assert public.complete_official_checkout(purchase.id,'cs_test_fixture',10000,shipping,null,null,'pi_fixture',false,320,0);
  assert not public.complete_official_checkout(purchase.id,'cs_test_fixture',10000,shipping,null,null,'pi_fixture',false,320,0);
  assert (select available_units from public.official_inventory where listing_id=drop_id)=1, 'payment and replay leave remaining stock';
  perform public.record_official_payment(purchase.id,'pi_fixture',320,350);
  perform public.record_official_payment(purchase.id,'pi_fixture',null,0);
  assert (select refunded_cents from public.official_order_details where order_id=purchase.id)=350,'stale events cannot erase refunds';
  perform public.set_official_supplier(supplier,'Fixture Supplier','Private fixture contact',true,false);
  begin
    perform public.fulfill_official_order(purchase.id,supplier,null,null);
    raise check_violation using message='Inactive supplier assigned';
  exception when raise_exception then null;
  end;
  perform public.set_official_supplier(supplier,'Fixture Supplier','Private fixture contact',true,true);
  perform public.fulfill_official_order(purchase.id,supplier,'UPS','1Z1234567890123456');
  assert (select status from public.orders where id=purchase.id)='shipped';
  assert drop2_id is not null;
  assert (public.admin_metrics()->>'gross')::integer=0, 'test orders excluded from live sales volume';
  assert (public.admin_metrics()->>'test_gross')::integer=20000, 'test orders reported separately';
  assert (public.admin_metrics()->>'test_fees')::integer=700, 'only independent order charges commission';
end
$$;
reset role;

-- An official listing owner cannot change official inventory with ordinary seller privileges.
set local role authenticated;
do $$
begin
  update public.sneaker_listings set price_cents=500 where is_official;
  assert not found, 'official listings must reject direct owner changes';
  delete from public.sneaker_listings where is_official;
  assert not found, 'official listings must reject direct owner deletion';
end
$$;
reset role;

-- Verify auction prices, winner restrictions and the original connected payout path.
set local role service_role;
do $$
declare
  seller uuid:=md5('seller1')::uuid;
  buyer uuid:=md5('seller2')::uuid;
  outsider uuid:=md5('seller3')::uuid;
  room uuid:=md5('auction-room')::uuid;
  timed_buy uuid:=md5('timed-buy')::uuid;
  timed_win uuid:=md5('timed-win')::uuid;
  live_win uuid:=md5('live-win')::uuid;
  purchase public.orders;
begin
  insert into public.live_streams(id,seller_id,title,status) values(room,seller,'Fixture room','ended');
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,buy_now_cents,
    status,stream_id,ends_at,high_bidder_id,high_bid_cents)
  values
    (timed_buy,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,15000,'active',null,now()+interval '1 hour',null,null),
    (timed_win,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,null,'active',null,now()-interval '1 hour',buyer,12500),
    (live_win,seller,'Jordan',9,array['/fixture.webp'],'live_auction',5000,null,'active',room,now()-interval '1 hour',buyer,20000);
  purchase:=public.reserve_market_checkout(buyer,timed_buy,null,false,false);
  assert purchase.amount_cents=15000 and purchase.fee_cents=1050;
  begin
    perform public.reserve_market_checkout(outsider,timed_win,null,false,false);
    raise check_violation using message='A non-winner could settle the timed auction';
  exception when raise_exception then null;
  end;
  purchase:=public.reserve_market_checkout(buyer,timed_win,null,false,false);
  assert purchase.amount_cents=12500 and purchase.fee_cents=875;
  purchase:=public.reserve_market_checkout(buyer,live_win,room,false,false);
  assert purchase.amount_cents=20000 and purchase.fee_cents=1400 and purchase.stripe_account_id='acct_fixture_1';
end
$$;
reset role;

rollback;
