-- Post-conversion successor to tests/live-winner-autopay.sql (which covers
-- the pre-Phase-11 hold model). Run ONLY against an isolated SoldKicks
-- schema with all migrations AND
-- supabase/release-candidates/ordinary-live-autopay-setup-only.sql applied.
-- Never run against production. Everything rolls back.
-- The executable local equivalent is
-- tests/ordinary-live-autopay-setup-only.test.mjs (PGlite fixture).
begin;
insert into auth.users(id) values
  (md5('setup-seller')::uuid),(md5('setup-second')::uuid),
  (md5('setup-winner')::uuid),(md5('setup-outsider')::uuid);
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_SetupFixture'
  where id=md5('setup-seller')::uuid;
update public.marketplace_profiles set stripe_customer_id='cus_SetupSecond'
  where id=md5('setup-second')::uuid;
update public.marketplace_profiles set stripe_customer_id='cus_SetupWinner'
  where id=md5('setup-winner')::uuid;
-- Controls default closed; flipping them is a privileged action (not
-- service_role), exercised here inside the rolled-back transaction.
assert not (select bidding_enabled or settlement_enabled from public.live_auction_controls where id);
update public.live_auction_controls set bidding_enabled=true,settlement_enabled=true where id;
set local role service_role;

do $$
declare seller uuid:=md5('setup-seller')::uuid; second uuid:=md5('setup-second')::uuid;
  winner uuid:=md5('setup-winner')::uuid; outsider uuid:=md5('setup-outsider')::uuid;
  room uuid:=md5('setup-room')::uuid; item uuid:=md5('setup-item')::uuid;
  sc uuid:=md5('setup-consent-second')::uuid; wc uuid:=md5('setup-consent-winner')::uuid;
  fixture_shipping jsonb:='{"name":"Winner Fixture","address":{"line1":"123 Fixture Street","city":"Albany","state":"NY","postal_code":"12207","country":"US"}}';
  claim record; purchase uuid; round_at timestamptz; first_bid bigint; replay_bid bigint;
begin
  insert into public.live_streams(id,seller_id,title,status) values(room,seller,'Setup-only fixture','live');
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
    values(item,seller,'Jordan',9,array['/fixture.webp'],'live_auction',5000,'queued');
  perform public.start_automatic_flash_bid(room,seller,item,30,5000,'Setup-only fixture');
  select live_round_started_at into round_at from public.sneaker_listings where id=item;
  insert into public.live_bid_consents(buyer_id,livemode,consent_id,customer_id,setup_session_id,shipping)
    values(second,false,sc,'cus_SetupSecond','cs_test_setup_first',fixture_shipping),
          (winner,false,wc,'cus_SetupWinner','cs_test_setup_winner',fixture_shipping);
  -- No direct bid, no legacy hold writers.
  begin
    perform public.place_bid(second,item,room);
    raise check_violation using message='Legacy bid bypassed eligibility';
  exception when raise_exception then null;
  end;
  begin
    perform public.prepare_live_bid_hold(md5('setup-hold')::uuid,second,room,item,false,round_at,5000);
    raise check_violation using message='Hold creation was not retired';
  exception when raise_exception then null;
  end;
  -- Free bidding with request-UUID idempotency; outbid buyer re-bids at once.
  select id into first_bid from public.place_eligible_live_bid(
    second,room,item,false,round_at,5000,sc,'cus_SetupSecond','pm_SetupSecond',md5('setup-req-1')::uuid);
  select id into replay_bid from public.place_eligible_live_bid(
    second,room,item,false,round_at,5000,sc,'cus_SetupSecond','pm_SetupSecond',md5('setup-req-1')::uuid);
  assert replay_bid=first_bid,'Request replay must return the original bid';
  begin
    perform public.place_eligible_live_bid(
      second,room,item,false,round_at,5500,sc,'cus_SetupSecond','pm_SetupSecond',md5('setup-req-1')::uuid);
    raise check_violation using message='Conflicting request reuse was accepted';
  exception when raise_exception then null;
  end;
  begin
    perform public.place_eligible_live_bid(
      winner,room,item,false,round_at,5000,wc,'cus_SetupWinner','pm_SetupWinner',md5('setup-req-2')::uuid);
    raise check_violation using message='Stale-amount bid was accepted';
  exception when raise_exception then null;
  end;
  perform public.place_eligible_live_bid(
    winner,room,item,false,round_at,5500,wc,'cus_SetupWinner','pm_SetupWinner',md5('setup-req-2')::uuid);
  perform public.place_eligible_live_bid(
    second,room,item,false,round_at,6000,sc,'cus_SetupSecond','pm_SetupSecond',md5('setup-req-3')::uuid);
  assert not exists(select 1 from public.live_bid_holds where listing_id=item),
    'Bidding created a hold row';
  assert not exists(select 1 from public.orders where listing_id=item),'Bids created a payment order';
  assert not exists(select 1 from public.claim_live_winner_settlement(item,false)),
    'An open auction was claimed';
  -- Winner settlement claim: one order, 7% fee, destination pinned, no intent.
  update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second' where id=item;
  perform public.end_flash_bid(room,seller,item);
  assert not exists(select 1 from public.claim_live_winner_settlement(item,true)),
    'A test bid was claimed in live mode';
  assert exists(select 1 from public.list_due_automatic_live_winners(false) where listing_id=item);
  begin
    perform public.reserve_manual_market_checkout(second,item,null,false,false);
    raise check_violation using message='Legacy checkout accepted an automatic winner';
  exception when raise_exception then null;
  end;
  select * into claim from public.claim_live_winner_settlement(item,false);
  purchase:=claim.order_id;
  assert purchase is not null and claim.claimed and claim.intent_id is null;
  assert claim.amount_cents=6000 and claim.fee_cents=420
    and claim.stripe_account_id='acct_SetupFixture' and claim.shipping=fixture_shipping;
  assert (select count(*) from public.orders where listing_id=item)=1;
  assert exists(select 1 from public.claim_live_winner_settlement(item,false)
    where order_id=purchase and not claimed);
  -- Bind-once, then canceled is distinct, sticky, and restartable.
  assert public.bind_live_winner_intent(purchase,'pi_SetupWinner');
  assert public.bind_live_winner_intent(purchase,'pi_SetupWinner');
  begin
    perform public.bind_live_winner_intent(purchase,'pi_SetupOther');
    raise check_violation using message='A second intent was bound to the order';
  exception when raise_exception then null;
  end;
  perform public.set_live_winner_payment(purchase,'pi_SetupWinner',6000,false,'canceled',null);
  assert exists(select 1 from public.live_auction_payments
    where order_id=purchase and state='canceled');
  assert not public.set_live_winner_payment(purchase,'pi_SetupWinner',6000,false,'processing',null);
  begin
    perform public.restart_automatic_live_bid(purchase,outsider,'pi_SetupWinner',false);
    raise check_violation using message='An outsider restarted the auction';
  exception when raise_exception then null;
  end;
  assert public.restart_automatic_live_bid(purchase,seller,'pi_SetupWinner',false);
  assert exists(select 1 from public.orders where id=purchase and status='expired');
  assert not exists(select 1 from public.claim_live_winner_settlement(item,false)),
    'Old bid was re-used on restart';
  -- Restarted round sells and pays exactly once.
  select live_round_started_at into round_at from public.sneaker_listings where id=item;
  perform public.place_eligible_live_bid(
    winner,room,item,false,round_at,5000,wc,'cus_SetupWinner','pm_SetupWinner',md5('setup-req-4')::uuid);
  update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second' where id=item;
  perform public.end_flash_bid(room,seller,item);
  select * into claim from public.claim_live_winner_settlement(item,false);
  assert claim.order_id is distinct from purchase and claim.amount_cents=5000 and claim.fee_cents=350;
  assert public.bind_live_winner_intent(claim.order_id,'pi_SetupPaid');
  assert public.set_live_winner_payment(claim.order_id,'pi_SetupPaid',5000,false,'paid','fixture@example.test');
  assert not public.set_live_winner_payment(claim.order_id,'pi_SetupPaid',5000,false,'paid','fixture@example.test');
  assert exists(select 1 from public.orders o where o.id=claim.order_id
    and o.status='awaiting_shipment' and o.shipping=fixture_shipping);
  assert exists(select 1 from public.sneaker_listings where id=item and status='sold');
  assert not has_function_privilege('authenticated',
    'public.place_eligible_live_bid(uuid,uuid,uuid,boolean,timestamptz,integer,uuid,text,text,uuid)','execute');
  assert not has_function_privilege('authenticated','public.claim_live_winner_settlement(uuid,boolean)','execute');
  assert not has_function_privilege('authenticated','public.bind_live_winner_intent(uuid,text)','execute');
  assert not has_table_privilege('authenticated','public.live_auction_controls','select');
  assert not has_table_privilege('authenticated','public.live_bid_requests','select');
end $$;
rollback;
