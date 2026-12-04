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
  room uuid:=md5('auto-room')::uuid; item uuid:=md5('auto-item')::uuid;
  sc uuid:=md5('auto-consent-second')::uuid; wc uuid:=md5('auto-consent-winner')::uuid;
  fixture_shipping jsonb:='{"name":"Winner Fixture","address":{"line1":"123 Fixture Street","city":"Albany","state":"NY","postal_code":"12207","country":"US"}}';
  claim record; purchase uuid; result boolean;
begin
  insert into public.live_streams(id,seller_id,title,status) values(room,seller,'Automatic fixture','live');
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
    values(item,seller,'Jordan',9,array['/fixture.webp'],'live_auction',5000,'queued');
  perform public.start_automatic_flash_bid(room,seller,item,30,5000,'Winner fixture');
  assert not exists(select 1 from public.claim_live_winner_payment(item,false));
  begin
    perform public.place_authorized_live_bid(outsider,room,item,false,wc,'cus_AutoWinner','pm_AutoWinner');
    raise check_violation using message='Another buyer was allowed to reuse consent';
  exception when raise_exception then null;
  end;
  insert into public.live_bid_consents(buyer_id,livemode,consent_id,customer_id,setup_session_id,shipping)
    values(second,false,sc,'cus_AutoSecond','cs_test_first',fixture_shipping),
          (winner,false,wc,'cus_AutoWinner','cs_test_winner',fixture_shipping);
  perform public.place_authorized_live_bid(second,room,item,false,sc,'cus_AutoSecond','pm_AutoSecond');
  perform public.place_authorized_live_bid(winner,room,item,false,wc,'cus_AutoWinner','pm_AutoWinner');
  assert not exists(select 1 from public.orders where listing_id=item),'Bids created a payment order';
  assert not exists(select 1 from public.claim_live_winner_payment(item,false)),'An open auction was claimed';
  perform public.end_flash_bid(room,seller,item);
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
  assert claim.amount_cents=5500 and claim.fee_cents=385 and claim.shipping=fixture_shipping;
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
  perform public.place_authorized_live_bid(winner,room,item,false,wc,'cus_AutoWinner','pm_AutoWinner');
  perform public.end_flash_bid(room,seller,item);
  select * into claim from public.claim_live_winner_payment(item,false);
  assert claim.order_id is distinct from purchase and claim.amount_cents=5000;
  assert public.set_live_winner_payment(claim.order_id,'pi_AutoPaid',5000,false,'paid','fixture@example.test');
  assert not public.set_live_winner_payment(claim.order_id,'pi_AutoPaid',5000,false,'paid','fixture@example.test');
  assert exists(select 1 from public.orders o where o.id=claim.order_id and o.status='awaiting_shipment' and o.shipping=fixture_shipping);
  assert exists(select 1 from public.sneaker_listings where id=item and status='sold');
  assert not has_function_privilege('authenticated','public.claim_live_winner_payment(uuid,boolean)','execute');
  assert not has_table_privilege('authenticated','public.live_bid_consents','select');
end $$;
rollback;
