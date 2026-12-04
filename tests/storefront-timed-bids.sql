begin;
insert into auth.users (id) values
  (md5('storefront-seller')::uuid),(md5('storefront-first')::uuid),
  (md5('storefront-second')::uuid),(md5('storefront-no-card')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_StorefrontFixture'
  where id=md5('storefront-seller')::uuid;
update public.marketplace_profiles set has_payment_method=true
  where id in (md5('storefront-first')::uuid,md5('storefront-second')::uuid);

set local role service_role;
insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,
    price_cents,status,storefront_starts_at,storefront_duration_seconds,ends_at)
  select md5(v.id)::uuid,md5('storefront-seller')::uuid,'Jordan',v.id,9,array['/fixture.webp'],
    'timed_auction',5000,'active',v.starts,30,v.starts+interval '30 seconds'
  from (values
    ('storefront-future',clock_timestamp()+interval '1 hour'),
    ('storefront-expired',clock_timestamp()-interval '1 hour'),
    ('storefront-ordered',clock_timestamp()-interval '1 hour'),
    ('storefront-pending',clock_timestamp()-interval '1 second')
  ) v(id,starts);
insert into public.bids(listing_id,bidder_id,amount_cents)
  values (md5('storefront-expired')::uuid,md5('storefront-first')::uuid,5000);
update public.sneaker_listings set high_bidder_id=md5('storefront-first')::uuid,high_bid_cents=5000
  where id=md5('storefront-expired')::uuid;
insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
  select md5(v)::uuid,md5('storefront-first')::uuid,md5('storefront-seller')::uuid,5000,350,
    'acct_StorefrontFixture',clock_timestamp()+interval '1 hour'
  from (values ('storefront-pending'),('storefront-ordered')) items(v);

reset role;
set local role anon;
do $$
begin
  assert not exists(select 1 from public.sneaker_listings where id=md5('storefront-future')::uuid),
    'Scheduled bid leaked to guest';
  assert not has_function_privilege(current_user,'public.place_storefront_bid(uuid,uuid,integer)','EXECUTE');
  assert not has_function_privilege(current_user,'public.relist_storefront_bid(uuid,uuid,timestamptz,integer)','EXECUTE');
end $$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',md5('storefront-first')::uuid::text,true);
do $$
begin
  assert not exists(select 1 from public.sneaker_listings where id=md5('storefront-future')::uuid),
    'Scheduled bid leaked to another account';
  assert not has_function_privilege(current_user,'public.place_storefront_bid(uuid,uuid,integer)','EXECUTE');
  assert not has_function_privilege(current_user,'public.relist_storefront_bid(uuid,uuid,timestamptz,integer)','EXECUTE');
end $$;

select set_config('request.jwt.claim.sub',md5('storefront-seller')::uuid::text,true);
do $$
begin
  assert exists(select 1 from public.sneaker_listings where id=md5('storefront-future')::uuid),
    'Seller cannot see scheduled listing';
  begin
    update public.sneaker_listings set price_cents=6000 where id=md5('storefront-future')::uuid;
    raise check_violation using message='Seller changed price after publishing';
  exception when raise_exception then null;
  end;
  begin
    delete from public.sneaker_listings where id=md5('storefront-future')::uuid;
    raise check_violation using message='Seller deleted a published storefront bid';
  exception when raise_exception then null;
  end;
  begin
    update public.sneaker_listings set storefront_duration_seconds=60 where id=md5('storefront-future')::uuid;
    raise check_violation using message='Seller changed duration directly';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
set local role service_role;
do $$
declare
  seller uuid:=md5('storefront-seller')::uuid;
  first_bidder uuid:=md5('storefront-first')::uuid;
  second_bidder uuid:=md5('storefront-second')::uuid;
  no_card uuid:=md5('storefront-no-card')::uuid;
  future uuid:=md5('storefront-future')::uuid;
  expired uuid:=md5('storefront-expired')::uuid;
  ordered uuid:=md5('storefront-ordered')::uuid;
  pending uuid:=md5('storefront-pending')::uuid;
  active uuid:=md5('storefront-active')::uuid;
  legacy uuid:=md5('storefront-legacy')::uuid;
  fixed uuid:=md5('storefront-fixed')::uuid;
  live_item uuid:=md5('storefront-live')::uuid;
  starts timestamptz:=clock_timestamp()-interval '22 seconds';
  original_end timestamptz:=starts+interval '30 seconds';
  result public.bids;
  fresh uuid;
begin
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,
      price_cents,status,storefront_starts_at,storefront_duration_seconds,ends_at)
    values(active,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',starts,30,original_end),
          (legacy,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',null,null,clock_timestamp()+interval '1 minute'),
          (fixed,seller,'Jordan',9,array['/fixture.webp'],'buy_now',5000,'active',null,null,null),
          (live_item,seller,'Jordan',9,array['/fixture.webp'],'live_auction',5000,'queued',null,null,null);

  begin
    insert into public.sneaker_listings(seller_id,brand,us_size,photo_urls,listing_type,
      price_cents,status,storefront_starts_at,storefront_duration_seconds,ends_at)
    values(seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',starts,29,original_end);
    raise sqlstate 'P0004' using message='Invalid duration accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.sneaker_listings(seller_id,brand,us_size,photo_urls,listing_type,
      price_cents,status,storefront_starts_at,storefront_duration_seconds,ends_at)
    values(seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',starts,30,original_end+interval '1 second');
    raise sqlstate 'P0004' using message='Misaligned cutoff accepted';
  exception when check_violation then null;
  end;
  begin
    update public.sneaker_listings set ends_at=original_end+interval '1 second' where id=active;
    raise check_violation using message='Service update extended an existing timer';
  exception when raise_exception then null;
  end;

  begin perform public.place_storefront_bid(first_bidder,future,5000);
    raise check_violation using message='Bid accepted before start';
  exception when raise_exception then assert sqlerrm like '%not started'; end;
  begin perform public.place_storefront_bid(first_bidder,expired,5500);
    raise check_violation using message='Bid accepted after deadline';
  exception when raise_exception then assert sqlerrm like '%closed'; end;
  begin perform public.place_storefront_bid(seller,active,5000);
    raise check_violation using message='Self-bid accepted';
  exception when raise_exception then null; end;
  begin perform public.place_storefront_bid(second_bidder,pending,5000);
    raise check_violation using message='Bid accepted during pending order';
  exception when raise_exception then assert sqlerrm like 'Checkout%'; end;
  begin perform public.place_storefront_bid(no_card,active,5000);
    raise check_violation using message='Bid accepted without saved card';
  exception when raise_exception then assert sqlerrm like 'Save a card%'; end;
  begin perform public.place_storefront_bid(first_bidder,active,5100);
    raise check_violation using message='Wrong bid accepted';
  exception when raise_exception then assert sqlerrm like 'The bid changed%'; end;

  result:=public.place_storefront_bid(first_bidder,active,5000);
  assert result.amount_cents=5000 and result.bidder_id=first_bidder;
  begin perform public.place_storefront_bid(first_bidder,active,5500);
    raise check_violation using message='Highest bidder submitted repeat bid';
  exception when raise_exception then null; end;
  begin perform public.place_storefront_bid(second_bidder,active,5000);
    raise check_violation using message='Stale second bid accepted';
  exception when raise_exception then assert sqlerrm like 'The bid changed%'; end;
  result:=public.place_storefront_bid(second_bidder,active,5500);
  assert result.amount_cents=5500 and result.bidder_id=second_bidder;
  assert (select ends_at=original_end and high_bidder_id=second_bidder and high_bid_cents=5500
    from public.sneaker_listings where id=active),'Late bid changed the deadline or winner state';
  assert not exists(select 1 from public.orders where listing_id=active),'Preview bid created an order';
  begin perform public.place_bid(first_bidder,active,null);
    raise check_violation using message='Legacy path bid on managed listing';
  exception when raise_exception then assert sqlerrm like 'Use the storefront bid%'; end;
  begin perform public.place_bid(first_bidder,active);
    raise check_violation using message='Legacy overload bid on managed listing';
  exception when raise_exception then assert sqlerrm like 'Use the storefront bid%'; end;
  begin perform public.reserve_checkout(first_bidder,expired,null);
    raise check_violation using message='Legacy checkout charged a preview winner';
  exception when raise_exception then assert sqlerrm like 'Storefront bid checkout is not available%'; end;
  begin perform public.reserve_manual_market_checkout(first_bidder,expired,null,false,false);
    raise check_violation using message='Marketplace checkout bypassed managed preview guard';
  exception when raise_exception then assert sqlerrm like 'Storefront bid checkout is not available%'; end;
  begin perform public.place_storefront_bid(first_bidder,live_item,5000);
    raise check_violation using message='Storefront bid path accepted a live-only item';
  exception when raise_exception then null; end;
  begin perform public.place_storefront_bid(first_bidder,legacy,5000);
    raise check_violation using message='Storefront bid path accepted a legacy timed item';
  exception when raise_exception then null; end;
  result:=public.place_bid(first_bidder,legacy,null);
  assert result.amount_cents=5000,'Legacy timed path changed';
  assert (public.reserve_checkout(first_bidder,fixed,null)).amount_cents=5000,'Fixed-price checkout changed';

  begin perform public.relist_storefront_bid(second_bidder,expired,null,30);
    raise check_violation using message='Wrong seller cloned a bid';
  exception when raise_exception then null; end;
  begin perform public.relist_storefront_bid(seller,future,null,30);
    raise check_violation using message='Seller relisted before close';
  exception when raise_exception then null; end;
  begin perform public.relist_storefront_bid(seller,ordered,null,30);
    raise check_violation using message='Seller relisted an order in progress';
  exception when raise_exception then null; end;
  fresh:=public.relist_storefront_bid(seller,expired,null,30);
  assert fresh is distinct from expired;
  assert (select storefront_relisted_from=expired and high_bidder_id is null and high_bid_cents is null
    from public.sneaker_listings where id=fresh),'Relist reused bid or lost lineage';
  assert exists(select 1 from public.bids where listing_id=expired and bidder_id=first_bidder),'Relist removed bid history';
  assert not exists(select 1 from public.bids where listing_id=fresh),'Relist copied bids to new item';
  begin perform public.relist_storefront_bid(seller,expired,null,30);
    raise check_violation using message='Second direct successor accepted';
  exception when raise_exception then null; end;
end $$;
rollback;
