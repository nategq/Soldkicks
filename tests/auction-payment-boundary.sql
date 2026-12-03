begin;

insert into auth.users(id) values
  (md5('bidding-check-seller')::uuid),
  (md5('bidding-check-buyer')::uuid),
  (md5('bidding-check-live-buyer')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_bidding_fixture'
where id=md5('bidding-check-seller')::uuid;
update public.marketplace_profiles set has_payment_method=true
where id=md5('bidding-check-live-buyer')::uuid;

set local role service_role;
do $$
declare
  seller uuid:=md5('bidding-check-seller')::uuid;
  buyer uuid:=md5('bidding-check-buyer')::uuid;
  live_buyer uuid:=md5('bidding-check-live-buyer')::uuid;
  room uuid:=md5('bidding-check-room')::uuid;
  timed_pair uuid:=md5('bidding-check-timed')::uuid;
  live_pair uuid:=md5('bidding-check-live')::uuid;
  bid public.bids;
  purchase public.orders;
begin
  insert into public.live_streams(id,seller_id,title,status) values(room,seller,'Live bidding fixture','live');
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status,stream_id,ends_at)
  values
    (timed_pair,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',null,now()+interval '1 hour'),
    (live_pair,seller,'Jordan',9,array['/fixture.webp'],'live_auction',5000,'active',room,null);
  update public.live_streams set pinned_listing_id=live_pair where id=room;

  bid:=public.place_bid(buyer,timed_pair,null);
  assert bid.bidder_id=buyer and bid.amount_cents=5000, 'Timed bids must accept a buyer without a card';
  assert not exists(select 1 from public.orders where listing_id=timed_pair), 'A timed bid must not create an order';

  begin
    perform public.place_bid(buyer,live_pair,room);
    raise check_violation using message='Live bidding accepted a buyer without a card';
  exception when raise_exception then
    assert sqlerrm='Save a card in your profile before bidding live', 'Unexpected live-bid rejection';
  end;
  bid:=public.place_bid(live_buyer,live_pair,room);
  assert bid.bidder_id=live_buyer and bid.amount_cents=5000, 'Live bids must accept a buyer with a saved card';

  update public.sneaker_listings set ends_at=now()-interval '1 minute' where id=timed_pair;
  purchase:=public.reserve_market_checkout(buyer,timed_pair,null,false,false);
  assert purchase.buyer_id=buyer and purchase.status='pending' and purchase.amount_cents=5000
    and purchase.fee_cents=350 and purchase.stripe_account_id='acct_bidding_fixture', 'Timed winner must proceed to checkout';
end
$$;
reset role;

do $$
begin
  assert not has_function_privilege('anon','public.place_bid(uuid,uuid,uuid)','execute');
  assert not has_function_privilege('authenticated','public.place_bid(uuid,uuid,uuid)','execute');
end
$$;

rollback;
