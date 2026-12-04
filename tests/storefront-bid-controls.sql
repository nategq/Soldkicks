begin;
insert into auth.users(id) values
  (md5('controls-seller')::uuid),(md5('controls-other-seller')::uuid),
  (md5('controls-buyer')::uuid),(md5('controls-buyer-two')::uuid),(md5('controls-unverified')::uuid);
update public.marketplace_profiles set seller_verified=true
  where id in (md5('controls-seller')::uuid,md5('controls-other-seller')::uuid);
update public.marketplace_profiles set stripe_customer_id='cus_ControlsWinner',has_payment_method=true
  where id=md5('controls-buyer')::uuid;
update public.marketplace_profiles set stripe_customer_id='cus_ControlsSecond',has_payment_method=true
  where id=md5('controls-buyer-two')::uuid;

set local role anon;
do $$
begin
  assert not has_function_privilege(current_user,'public.end_storefront_bid_now(uuid,uuid)','EXECUTE');
  assert not has_function_privilege(current_user,'public.set_storefront_bid_messages(uuid,uuid,boolean)','EXECUTE');
end $$;
reset role;
set local role authenticated;
do $$
begin
  assert not has_function_privilege(current_user,'public.end_storefront_bid_now(uuid,uuid)','EXECUTE');
  assert not has_function_privilege(current_user,'public.set_storefront_bid_messages(uuid,uuid,boolean)','EXECUTE');
  assert not has_column_privilege(current_user,'public.sneaker_listings','storefront_bid_messages_enabled','UPDATE');
  assert not has_column_privilege(current_user,'public.sneaker_listings','storefront_early_ended_at','UPDATE');
end $$;
reset role;

set local role service_role;
do $$
declare
  seller uuid:=md5('controls-seller')::uuid;
  other_seller uuid:=md5('controls-other-seller')::uuid;
  unverified uuid:=md5('controls-unverified')::uuid;
  winner uuid:=md5('controls-buyer')::uuid;
  runner uuid:=md5('controls-buyer-two')::uuid;
  auction uuid:=md5('controls-active')::uuid;
  empty_bid uuid:=md5('controls-empty')::uuid;
  scheduled uuid:=md5('controls-scheduled')::uuid;
  natural_bid uuid:=md5('controls-natural')::uuid;
  room_item uuid:=md5('controls-live-item')::uuid;
  legacy uuid:=md5('controls-legacy')::uuid;
  unverified_item uuid:=md5('controls-unverified-item')::uuid;
  started timestamptz:=clock_timestamp()-interval '1 minute';
  start_later timestamptz:=clock_timestamp()+interval '1 hour';
  original_end timestamptz:=started+interval '5 minutes';
  before_close timestamptz;
  ended_at timestamptz;
  first_bid public.bids;
  closed record;
  successor uuid;
begin
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,
    status,storefront_starts_at,storefront_duration_seconds,ends_at)
  values
    (auction,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',started,300,original_end),
    (empty_bid,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',started,300,original_end),
    (scheduled,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',start_later,300,start_later+interval '5 minutes'),
    (natural_bid,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',started,30,started+interval '30 seconds'),
    (room_item,seller,'Jordan',9,array['/fixture.webp'],'live_auction',5000,'queued',null,null,null),
    (legacy,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',null,null,original_end),
    (unverified_item,unverified,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',started,300,original_end);

  assert not (select l.storefront_bid_messages_enabled from public.sneaker_listings l where l.id=auction);
  assert public.set_storefront_bid_messages(seller,auction,true);
  assert public.set_storefront_bid_messages(seller,auction,true),'Setting retry should be idempotent';
  assert (select l.storefront_bid_messages_enabled from public.sneaker_listings l where l.id=auction);
  assert public.set_storefront_bid_messages(seller,scheduled,true),'Cannot prepare scheduled listing messaging';
  begin
    perform public.set_storefront_bid_messages(other_seller,auction,false);
    raise check_violation using message='Unowned storefront messages were disabled';
  exception when raise_exception then null; end;
  begin
    update public.sneaker_listings set storefront_bid_messages_enabled=false where id=auction;
    raise check_violation using message='Generic service update bypassed message RPC';
  exception when raise_exception then null; end;
  begin
    update public.sneaker_listings set ends_at=clock_timestamp(),storefront_early_ended_at=clock_timestamp() where id=auction;
    raise check_violation using message='Generic service update bypassed end RPC';
  exception when raise_exception then null; end;
  begin
    perform public.end_storefront_bid_now(other_seller,auction);
    raise check_violation using message='Unowned bid was ended';
  exception when raise_exception then null; end;
  begin
    perform public.end_storefront_bid_now(unverified,unverified_item);
    raise check_violation using message='Unverified seller ended auction';
  exception when raise_exception then null; end;
  begin
    perform public.end_storefront_bid_now(seller,scheduled);
    raise check_violation using message='Scheduled future bid was ended';
  exception when raise_exception then assert sqlerrm like 'A scheduled storefront bid%'; end;
  assert (select l.ends_at=start_later+interval '5 minutes' and l.storefront_early_ended_at is null
    from public.sneaker_listings l where l.id=scheduled);
  begin
    perform public.end_storefront_bid_now(seller,room_item);
    raise check_violation using message='Live Room item was ended through storefront RPC';
  exception when raise_exception then null; end;
  begin
    perform public.end_storefront_bid_now(seller,legacy);
    raise check_violation using message='Legacy auction ended through managed storefront RPC';
  exception when raise_exception then null; end;

  first_bid:=public.place_consented_storefront_bid(winner,auction,5000,'seti_Controls','cus_ControlsWinner','pm_ControlsWinner');
  before_close:=clock_timestamp();
  select * into closed from public.end_storefront_bid_now(seller,auction);
  ended_at:=closed.ends_at;
  assert closed.listing_id=auction and closed.had_bids and not closed.already_closed
    and closed.winning_bid_cents=5000 and closed.settlement_ready;
  assert ended_at>=before_close and ended_at<=clock_timestamp() and ended_at<original_end;
  assert (select l.ends_at=ended_at and l.storefront_early_ended_at=ended_at
    and l.storefront_duration_seconds=300 and l.storefront_starts_at=started
    and l.high_bidder_id=winner and l.high_bid_cents=5000 and l.storefront_bid_messages_enabled
    from public.sneaker_listings l where l.id=auction),'Early close changed the winner or scheduled audit fields';
  assert exists(select 1 from public.storefront_preview_bid_consents c where c.bid_id=first_bid.id);
  select * into closed from public.end_storefront_bid_now(seller,auction);
  assert closed.already_closed and closed.ends_at=ended_at and closed.winning_bid_cents=5000;
  begin
    perform public.place_consented_storefront_bid(runner,auction,5500,'seti_Controlslate','cus_ControlsSecond','pm_ControlsSecond');
    raise check_violation using message='Late bid changed closed winner';
  exception when raise_exception then assert sqlerrm like '%has closed'; end;
  assert not public.set_storefront_bid_messages(seller,auction,false),'Seller cannot disable an existing message setting';
  begin
    perform public.set_storefront_bid_messages(seller,auction,true);
    raise check_violation using message='Closed bid allowed inquiries to re-open';
  exception when raise_exception then null; end;
  select * into closed from public.end_storefront_bid_now(seller,empty_bid);
  assert not closed.had_bids and not closed.already_closed and not closed.settlement_ready and closed.winning_bid_cents is null;
  assert (public.prepare_storefront_preview_settlement(empty_bid)).id is null;
  successor:=public.relist_storefront_bid(seller,empty_bid,null,30);
  assert successor is not null,'Empty bid did not relist';
  assert (select l.storefront_early_ended_at is null and not l.storefront_bid_messages_enabled
    from public.sneaker_listings l where l.id=successor),'Relist copied early cutoff or messaging permissions';
  select * into closed from public.end_storefront_bid_now(seller,natural_bid);
  assert closed.already_closed and closed.ends_at=started+interval '30 seconds';
  assert (select l.storefront_early_ended_at is null from public.sneaker_listings l where l.id=natural_bid);
end $$;

-- Like the production worker, evaluate due rows in a fresh SQL statement.
do $$
declare
  seller uuid:=md5('controls-seller')::uuid;
  winner uuid:=md5('controls-buyer')::uuid;
  auction uuid:=md5('controls-active')::uuid;
  attempt public.storefront_preview_settlements;
begin
  assert exists(select 1 from public.list_due_storefront_preview_settlements() d where d.listing_id=auction),
    'Worker did not recognize the early cutoff';
  attempt:=public.prepare_storefront_preview_settlement(auction);
  assert attempt.buyer_id=winner and attempt.amount_cents=5000 and exists(
    select 1 from public.bids b where b.id=attempt.bid_id and b.listing_id=auction and b.bidder_id=winner
  ),'Worker used wrong winning bid';
  assert not exists(select 1 from public.orders where listing_id=auction),'End Now created a marketplace order';
  begin
    perform public.relist_storefront_bid(seller,auction,null,30);
    raise check_violation using message='Relist bypassed unsettled early winner';
  exception when raise_exception then null; end;
end $$;
rollback;
