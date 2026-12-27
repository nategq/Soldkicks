-- Pre-Phase-11 hold-model suite: run only against a schema WITHOUT
-- supabase/release-candidates/ordinary-live-autopay-setup-only.sql applied.
-- Post-conversion successor: tests/ordinary-live-autopay-setup-only.sql
-- (hosted schema) and tests/ordinary-live-autopay-setup-only.test.mjs
-- (executable PGlite fixture).
begin;
insert into auth.users(id) values
  (md5('auto-seller')::uuid),(md5('auto-second')::uuid),(md5('auto-winner')::uuid),(md5('auto-outsider')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_AutomaticFixture'
  where id=md5('auto-seller')::uuid;
update public.marketplace_profiles set stripe_customer_id='cus_AutoSecond' where id=md5('auto-second')::uuid;
update public.marketplace_profiles set stripe_customer_id='cus_AutoWinner' where id=md5('auto-winner')::uuid;
set local role service_role;

do $$
declare seller uuid:=md5('auto-seller')::uuid; second uuid:=md5('auto-second')::uuid;
  winner uuid:=md5('auto-winner')::uuid; outsider uuid:=md5('auto-outsider')::uuid;
  room uuid:=md5('auto-room')::uuid; item uuid:=md5('auto-item')::uuid; empty_item uuid:=md5('empty-item')::uuid;
  sc uuid:=md5('auto-consent-second')::uuid; wc uuid:=md5('auto-consent-winner')::uuid;
  fixture_shipping jsonb:='{"name":"Winner Fixture","address":{"line1":"123 Fixture Street","city":"Albany","state":"NY","postal_code":"12207","country":"US"}}';
  claim record; purchase uuid; result boolean; round_at timestamptz;
  low_hold public.live_bid_holds; high_hold public.live_bid_holds; stale_hold public.live_bid_holds;
begin
  insert into public.live_streams(id,seller_id,title,status) values(room,seller,'Automatic fixture','live');
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
    values(item,seller,'Jordan',9,array['/fixture.webp'],'live_auction',5000,'queued');
  perform public.start_automatic_flash_bid(room,seller,item,30,5000,'Winner fixture');
  select live_round_started_at into round_at from public.sneaker_listings where id=item;
  assert not exists(select 1 from public.claim_live_winner_payment(item,false));
  begin
    perform public.place_authorized_live_bid(md5('nonexistent')::uuid,outsider,room,item,false,wc,'cus_AutoWinner','pm_AutoWinner','pi_Missing',5000);
    raise check_violation using message='Another buyer was allowed to reuse consent';
  exception when raise_exception then null;
  end;
  insert into public.live_bid_consents(buyer_id,livemode,consent_id,customer_id,setup_session_id,shipping)
    values(second,false,sc,'cus_AutoSecond','cs_test_first',fixture_shipping),
          (winner,false,wc,'cus_AutoWinner','cs_test_winner',fixture_shipping);
  begin
    perform public.place_bid(second,item,room);
    raise check_violation using message='Legacy bid bypassed the bank gate';
  exception when raise_exception then null;
  end;
  low_hold:=public.prepare_live_bid_hold(md5('hold-one')::uuid,second,room,item,false,round_at,5000);
  update public.live_bid_holds set stripe_intent_id='pi_AutoSecond' where id=low_hold.id;
  begin
    insert into public.live_bid_holds(id,listing_id,buyer_id,livemode,round_started_at,amount_cents,fee_cents,destination)
      values(md5('double-hold')::uuid,item,second,true,round_at+interval '1 second',5000,350,'acct_AutomaticFixture');
    raise check_violation using message='Overlapping authorizations bypassed the single hold rule';
  exception when unique_violation then null;
  end;
  begin
    perform public.place_authorized_live_bid(low_hold.id,second,room,item,false,sc,'cus_AutoSecond','pm_AutoSecond','pi_AutoSecond',500);
    raise check_violation using message='An underfunded card was allowed to place a bid';
  exception when raise_exception then null;
  end;
  assert not exists(select 1 from public.bids where listing_id=item),'An underfunded bid was recorded';
  stale_hold:=public.prepare_live_bid_hold(md5('hold-stale')::uuid,winner,room,item,false,round_at,5000);
  update public.live_bid_holds set stripe_intent_id='pi_AutoStale' where id=stale_hold.id;
  perform public.place_authorized_live_bid(low_hold.id,second,room,item,false,sc,'cus_AutoSecond','pm_AutoSecond','pi_AutoSecond',5000);
  begin
    perform public.place_authorized_live_bid(stale_hold.id,winner,room,item,false,wc,'cus_AutoWinner','pm_AutoWinner','pi_AutoStale',5000);
    raise check_violation using message='A stale bid was accepted despite the changed price';
  exception when raise_exception then null;
  end;
  update public.live_bid_holds set expires_at=clock_timestamp()-interval '1 second' where id=stale_hold.id;
  assert exists(select 1 from public.list_releasable_live_bid_holds(false,item) where id=stale_hold.id);
  update public.live_bid_holds set released_at=clock_timestamp() where id=stale_hold.id;
  high_hold:=public.prepare_live_bid_hold(md5('hold-two')::uuid,winner,room,item,false,round_at,5500);
  if to_regprocedure('public.marketplace_independent_platform_fee(integer)') is not null then
    assert high_hold.fee_cents=385, 'A fresh $55 hold must use the 7% commission';
    -- Simulate a hold frozen at 5.9% before migration and not yet captured.
    update public.live_bid_holds set fee_cents=325 where id=high_hold.id;
  end if;
  update public.live_bid_holds set stripe_intent_id='pi_AutoWinner' where id=high_hold.id;
  perform public.place_authorized_live_bid(high_hold.id,winner,room,item,false,wc,'cus_AutoWinner','pm_AutoWinner','pi_AutoWinner',5500);
  assert exists(select 1 from public.list_releasable_live_bid_holds(false,item) where id=low_hold.id);
  assert not exists(select 1 from public.list_releasable_live_bid_holds(false,item) where id=high_hold.id);
  assert public.claim_releasable_live_bid_hold(low_hold.id,false);
  assert not public.claim_releasable_live_bid_hold(low_hold.id,true);
  assert not public.claim_releasable_live_bid_hold(high_hold.id,false), 'Never cancel the accepted leader';
  assert not exists(select 1 from public.list_releasable_live_bid_holds(true,item));
  begin
    perform public.prepare_live_bid_hold(md5('retry-outbid')::uuid,second,room,item,false,round_at,6000);
    raise check_violation using message='Outbid buyer was allowed a new hold before Stripe release';
  exception when raise_exception then null;
  end;
  begin
    perform public.end_flash_bid(room,seller,item);
    raise check_violation using message='Seller closed a funded timed round early';
  exception when raise_exception then null;
  end;
  assert not exists(select 1 from public.orders where listing_id=item),'Bids created a payment order';
  assert not exists(select 1 from public.claim_live_winner_payment(item,false)),'An open auction was claimed';
  update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second' where id=item;
  perform public.end_flash_bid(room,seller,item);
  begin
    perform public.prepare_live_bid_hold(md5('hold-late')::uuid,second,room,item,false,round_at,6000);
    raise check_violation using message='A closed round allowed a new authorization';
  exception when raise_exception then null;
  end;
  assert not exists(select 1 from public.claim_live_winner_payment(item,true)),'A test bid was claimed in live mode';
  assert exists(select 1 from public.list_due_automatic_live_winners(false) where listing_id=item);
  begin
    perform public.reserve_manual_market_checkout(winner,item,null,false,false);
    raise check_violation using message='Legacy checkout accepted an automatic winner';
  exception when raise_exception then null;
  end;
  select * into claim from public.claim_live_winner_payment(item,false);
  purchase:=claim.order_id;
  assert purchase is not null and claim.claimed and claim.buyer_customer='cus_AutoWinner' and claim.buyer_payment_method='pm_AutoWinner';
  assert claim.intent_id='pi_AutoWinner';
  assert claim.amount_cents=5500 and claim.fee_cents=case when to_regprocedure('public.marketplace_independent_platform_fee(integer)') is null then 385 else 325 end and claim.shipping=fixture_shipping;
  assert (select count(*) from public.orders where listing_id=item)=1;
  assert exists(select 1 from public.claim_live_winner_payment(item,false) where order_id=purchase and not claimed);
  begin
    perform public.set_live_winner_payment(purchase,'pi_AutoWinner',5400,false,'paid',null);
    raise check_violation using message='Wrong winning price was accepted';
  exception when raise_exception then null;
  end;
  perform public.set_live_winner_payment(purchase,'pi_AutoWinner',5500,false,'processing',null);
  perform public.set_live_winner_payment(purchase,'pi_AutoWinner',5500,false,'declined',null);
  assert exists(select 1 from public.live_auction_payments where order_id=purchase and state='declined');
  begin
    perform public.restart_automatic_live_bid(purchase,outsider,'pi_AutoWinner',false);
    raise check_violation using message='An outsider restarted the auction';
  exception when raise_exception then null;
  end;
  assert public.restart_automatic_live_bid(purchase,seller,'pi_AutoWinner',false);
  assert exists(select 1 from public.orders where id=purchase and status='expired');
  assert not exists(select 1 from public.claim_live_winner_payment(item,false)),'Old bid was re-used on restart';
  result:=public.set_live_winner_payment(purchase,'pi_AutoWinner',5500,false,'declined',null);
  assert not result;
  assert exists(select 1 from public.list_releasable_live_bid_holds(false,item) where id=high_hold.id);
  update public.live_bid_holds set released_at=clock_timestamp() where id=high_hold.id;
  select live_round_started_at into round_at from public.sneaker_listings where id=item;
  high_hold:=public.prepare_live_bid_hold(md5('hold-restart')::uuid,winner,room,item,false,round_at,5000);
  update public.live_bid_holds set stripe_intent_id='pi_AutoPaid' where id=high_hold.id;
  perform public.place_authorized_live_bid(high_hold.id,winner,room,item,false,wc,'cus_AutoWinner','pm_AutoWinner','pi_AutoPaid',5000);
  update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second' where id=item;
  perform public.end_flash_bid(room,seller,item);
  select * into claim from public.claim_live_winner_payment(item,false);
  assert claim.order_id is distinct from purchase and claim.amount_cents=5000;
  assert public.set_live_winner_payment(claim.order_id,'pi_AutoPaid',5000,false,'paid','fixture@example.test');
  assert not public.set_live_winner_payment(claim.order_id,'pi_AutoPaid',5000,false,'paid','fixture@example.test');
  assert exists(select 1 from public.orders o where o.id=claim.order_id and o.status='awaiting_shipment' and o.shipping=fixture_shipping);
  assert exists(select 1 from public.sneaker_listings where id=item and status='sold');
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
    values(empty_item,seller,'Jordan',9,array['/fixture.webp'],'live_auction',4500,'queued');
  perform public.start_automatic_flash_bid(room,seller,empty_item,30,4500,'No winner fixture');
  select live_round_started_at into round_at from public.sneaker_listings where id=empty_item;
  stale_hold:=public.prepare_live_bid_hold(md5('pending-empty-round')::uuid,second,room,empty_item,false,round_at,4500);
  update public.live_bid_holds set stripe_intent_id='pi_EmptyRound',expires_at=clock_timestamp()+interval '1 minute' where id=stale_hold.id;
  assert not exists(select 1 from public.list_releasable_live_bid_holds(false,empty_item));
  update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second' where id=empty_item;
  assert exists(select 1 from public.list_releasable_live_bid_holds(false,empty_item) where id=stale_hold.id),
    'A closed no-winner round must release a pending authorization without waiting for its lease';
  assert public.claim_releasable_live_bid_hold(stale_hold.id,false);
  assert (select expires_at<=clock_timestamp() from public.live_bid_holds where id=stale_hold.id);
  assert not exists(select 1 from public.claim_live_winner_payment(empty_item,false));
  assert not has_function_privilege('authenticated','public.claim_releasable_live_bid_hold(uuid,boolean)','execute');
  assert not has_function_privilege('authenticated','public.claim_live_winner_payment(uuid,boolean)','execute');
  assert not has_table_privilege('authenticated','public.live_bid_consents','select');
end $$;
rollback;
