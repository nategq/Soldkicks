-- Run against an isolated SoldKicks schema with all migrations applied.
begin;
insert into auth.users(id) values
  (md5('decline-seller')::uuid),(md5('decline-buyer')::uuid),(md5('decline-outsider')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_decline_fixture'
  where id=md5('decline-seller')::uuid;
set local role service_role;
do $$
declare
  seller uuid:=md5('decline-seller')::uuid;
  buyer uuid:=md5('decline-buyer')::uuid;
  outsider uuid:=md5('decline-outsider')::uuid;
  room uuid:=md5('decline-room')::uuid;
  item uuid:=md5('decline-item')::uuid;
  purchase public.orders;
begin
  insert into public.live_streams(id,seller_id,title,status) values(room,seller,'Decline recovery fixture','live');
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status,stream_id,ends_at,high_bidder_id,high_bid_cents)
  values(item,seller,'Jordan',9,array['/fixture.webp'],'live_auction',5000,'queued',null,null,null,null);
  begin
    perform public.start_flash_bid_with_promo(room,seller,item,30,5000,repeat('x',41));
    raise check_violation using message='Oversized promo was accepted';
  exception when raise_exception then null;
  end;
  perform public.start_flash_bid_with_promo(room,seller,item,30,5000,'🔥👟 Bid now');
  assert exists(select 1 from public.live_streams where id=room and auction_promo='🔥👟 Bid now');
  update public.sneaker_listings set ends_at=now()-interval '1 minute',high_bidder_id=buyer,high_bid_cents=5500 where id=item;
  purchase:=public.reserve_market_checkout(buyer,item,room,false,false);
  assert purchase.fee_cents=385;
  update public.orders set stripe_session_id='cs_test_declined_fixture' where id=purchase.id;
  perform public.record_live_payment_decline(purchase.id,'cs_test_wrong',false);
  assert not exists(select 1 from public.orders where id=purchase.id and live_payment_declined_at is not null);
  perform public.record_live_payment_decline(purchase.id,'cs_test_declined_fixture',true);
  assert not exists(select 1 from public.orders where id=purchase.id and live_payment_declined_at is not null);
  perform public.record_live_payment_decline(purchase.id,'cs_test_declined_fixture',false);
  perform public.record_live_payment_decline(purchase.id,'cs_test_declined_fixture',false);
  assert exists(select 1 from public.orders where id=purchase.id and live_payment_declined_at is not null and status='pending');
  begin
    perform public.restart_declined_live_bid(purchase.id,outsider,'cs_test_declined_fixture');
    raise check_violation using message='A different seller restarted the auction';
  exception when raise_exception then null;
  end;
  update public.orders set status='expired' where id=purchase.id;
  begin
    perform public.reserve_market_checkout(buyer,item,room,false,false);
    raise check_violation using message='An unresolved decline permitted a replacement checkout';
  exception when raise_exception then null;
  end;
  assert public.restart_declined_live_bid(purchase.id,seller,'cs_test_declined_fixture');
  assert exists(select 1 from public.sneaker_listings
    where id=item and status='active' and stream_id=room and high_bid_cents is null
      and high_bidder_id is null and ends_at>clock_timestamp() and price_cents=5000);
  assert exists(select 1 from public.orders where id=purchase.id and live_payment_relisted_at is not null and status='expired');
  begin
    perform public.restart_declined_live_bid(purchase.id,seller,'cs_test_declined_fixture');
    raise check_violation using message='Replay restarted the round twice';
  exception when raise_exception then null;
  end;
  assert not has_function_privilege('authenticated','public.restart_declined_live_bid(uuid,uuid,text)','execute');
  assert not has_function_privilege('anon','public.record_live_payment_decline(uuid,text,boolean)','execute');
end $$;
rollback;
