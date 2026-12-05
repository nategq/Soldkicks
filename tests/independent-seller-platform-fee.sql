begin;
insert into auth.users(id) values (md5('fee-seller')::uuid),(md5('fee-buyer')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_feeFixture'
where id=md5('fee-seller')::uuid;
set local role service_role;
do $$
declare
  seller uuid:=md5('fee-seller')::uuid;
  buyer uuid:=md5('fee-buyer')::uuid;
  held uuid:=md5('old-fee-listing')::uuid;
  fresh uuid:=md5('fresh-fee-listing')::uuid;
  timed uuid:=md5('timed-fee-listing')::uuid;
  order_row public.orders;
begin
  assert public.marketplace_independent_platform_fee(10000) = 700;
  assert public.marketplace_independent_platform_fee(1500) = 105;
  assert public.marketplace_independent_platform_fee(1550) = 109, 'Half-cent rounds up';
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
    values (held,seller,'Jordan',9,array['/fixture.webp'],'buy_now',10000,'active'),
           (fresh,seller,'Jordan',9,array['/fixture.webp'],'buy_now',10000,'active');
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
    values (held,buyer,seller,10000,590,'acct_feeFixture',clock_timestamp()+interval '45 minutes');
  order_row:=public.reserve_manual_market_checkout(buyer,held,null,false,false);
  assert order_row.fee_cents=590, 'A pending order keeps its original fee';
  order_row:=public.reserve_manual_market_checkout(buyer,fresh,null,false,false);
  assert order_row.fee_cents = 700, 'A newly reserved order uses 7%, excluding processing estimates';
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status,ends_at,high_bidder_id,high_bid_cents)
    values (timed,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',1500,'active',clock_timestamp()-interval '1 second',buyer,1550);
  order_row:=public.reserve_manual_market_checkout(buyer,timed,null,false,false);
  assert order_row.amount_cents=1550 and order_row.fee_cents=109, 'Timed auction winner uses the winning amount at 7%';
end;
$$;
rollback;
