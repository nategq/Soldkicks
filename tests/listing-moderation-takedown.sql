-- Disposable only. The real moderation and payment migrations must be applied.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  (md5('listing-mod-admin')::uuid,'mod@example.org',now()),
  (md5('listing-mod-seller')::uuid,'seller@example.org',now()),
  (md5('listing-mod-buyer')::uuid,'buyer@example.org',now()),
  (md5('listing-mod-other')::uuid,'other@example.org',now());
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_TakedownFixture'
  where id=md5('listing-mod-seller')::uuid;

set local role service_role;
do $$
declare
  moderator uuid:=md5('listing-mod-admin')::uuid;
  seller uuid:=md5('listing-mod-seller')::uuid;
  buyer uuid:=md5('listing-mod-buyer')::uuid;
  other_user uuid:=md5('listing-mod-other')::uuid;
  item uuid:=md5('listing-mod-item')::uuid;
  open_checkout uuid:=md5('listing-mod-pending')::uuid;
  untouched uuid:=md5('listing-mod-visible')::uuid;
  live_item uuid:=md5('listing-mod-live')::uuid;
  room uuid:=md5('listing-mod-live-room')::uuid;
  bid_item uuid:=md5('listing-mod-timed')::uuid;
  official uuid:=md5('listing-mod-official')::uuid;
  start_at timestamptz:=clock_timestamp()-interval '1 minute';
  paid_order public.orders;
  waiting_order public.orders;
  response jsonb;
  safe_hold uuid:=md5('listing-mod-hold-uncommitted')::uuid;
  protected_hold uuid:=md5('listing-mod-hold-pending')::uuid;
  safe_bid bigint;
  protected_bid bigint;
begin
  insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,is_official)
  values
    (item,seller,'FixtureTakedown','Paid history',9,array['/shot.webp'],'buy_now',10000,'active',false),
    (open_checkout,seller,'FixtureTakedown','Pending history',9,array['/shot.webp'],'buy_now',10000,'active',false),
    (untouched,seller,'FixtureTakedown','Visible',9,array['/shot.webp'],'buy_now',10000,'active',false),
    (live_item,seller,'FixtureTakedown','Live',9,array['/shot.webp'],'live_auction',10000,'queued',false),
    (official,seller,'FixtureTakedown','Official',9,array['/shot.webp'],'buy_now',10000,'active',true);
  insert into public.official_inventory(listing_id,sourcing_reference,wholesale_cents,shipping_cents,fulfillment_cents,available_units,enabled)
  values(official,'Fixture',5000,0,0,1,true);
  insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,
    storefront_starts_at,storefront_duration_seconds,ends_at)
  values(bid_item,seller,'FixtureTakedown','Managed timed',9,array['/shot.webp'],'timed_auction',10000,'active',
    start_at,300,start_at+interval '5 minutes');

  paid_order:=public.reserve_manual_market_checkout(buyer,item,null,false,false);
  update public.orders set status='paid' where id=paid_order.id;
  waiting_order:=public.reserve_manual_market_checkout(buyer,open_checkout,null,false,false);
  insert into public.live_streams(id,seller_id,title,status) values(room,seller,'Fixture Room','live');
  perform public.start_flash_bid(room,seller,live_item,30,10000);
  assert (select pinned_listing_id=live_item from public.live_streams where id=room);
  insert into public.bids(listing_id,bidder_id,amount_cents) values(live_item,other_user,10000) returning id into protected_bid;
  insert into public.bids(listing_id,bidder_id,amount_cents) values(live_item,buyer,10500) returning id into safe_bid;
  update public.sneaker_listings set high_bidder_id=buyer,high_bid_cents=10500 where id=live_item;
  insert into public.live_bid_holds(id,listing_id,buyer_id,livemode,round_started_at,amount_cents,fee_cents,destination,stripe_intent_id,bid_id)
  values(safe_hold,live_item,buyer,false,clock_timestamp(),10500,735,'acct_TakedownFixture','pi_TakedownSafe',safe_bid),
    (protected_hold,live_item,other_user,false,clock_timestamp(),10000,700,'acct_TakedownFixture','pi_TakedownOrder',protected_bid);
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at,stripe_payment_intent_id)
  values(live_item,other_user,seller,10000,700,'acct_TakedownFixture',clock_timestamp()+interval '1 hour','pi_TakedownOrder');

  begin
    perform public.moderator_hide_listing(buyer,'mod@example.org',item,'No permission');
    raise check_violation using message='non-admin service actor unexpectedly authorized';
  exception when raise_exception then null; end;
  begin
    update public.sneaker_listings set moderated_at=clock_timestamp() where id=item;
    raise check_violation using message='unarbitrated write bypassed audit';
  exception when raise_exception then null; end;

  response:=public.moderator_hide_listing(moderator,'mod@example.org',item,'Unsafe listing');
  assert response @> '{"alreadyHidden":false}';
  assert public.moderator_hide_listing(moderator,'mod@example.org',item,'Repeated request') @> '{"alreadyHidden":true}';
  assert (select count(*) from public.marketplace_moderation_actions where listing_id=item and action='hide_listing')=1;
  assert exists(select 1 from public.sneaker_listings where id=item and moderated_at is not null);
  assert exists(select 1 from public.orders where id=paid_order.id and listing_id=item and status='paid');
  assert not public.marketplace_listing_allows_new_trade(item,buyer);
  begin
    perform public.reserve_manual_market_checkout(other_user,item,null,false,false);
    raise check_violation using message='hidden listing allowed new checkout';
  exception when raise_exception then null; end;

  perform public.moderator_hide_listing(moderator,'mod@example.org',open_checkout,'Unsafe listing');
  assert exists(select 1 from public.orders where id=waiting_order.id and status='pending' and stripe_session_id is null);
  begin
    update public.orders set stripe_session_id='cs_test_CannotBind' where id=waiting_order.id;
    raise check_violation using message='hidden listing allowed new hosted checkout binding';
  exception when raise_exception then null; end;
  update public.orders set status='paid',stripe_session_id='cs_test_CompletedBeforeModeration' where id=waiting_order.id;
  assert exists(select 1 from public.orders where id=waiting_order.id and status='paid'
    and stripe_session_id='cs_test_CompletedBeforeModeration');

  response:=public.moderator_hide_listing(moderator,'mod@example.org',live_item,'Unsafe live listing');
  assert response->>'roomId'=room::text;
  assert (select status='live' and pinned_listing_id is null from public.live_streams where id=room);
  assert (select live_moderated_at is not null and moderated_at is not null from public.sneaker_listings where id=live_item);
  assert exists(select 1 from public.list_releasable_live_bid_holds(false,live_item) where id=safe_hold);
  assert not exists(select 1 from public.list_releasable_live_bid_holds(false,live_item) where id=protected_hold);
  assert public.claim_releasable_live_bid_hold(safe_hold,false);
  assert not public.claim_releasable_live_bid_hold(protected_hold,false);
  begin
    update public.live_streams set pinned_listing_id=live_item where id=room;
    raise check_violation using message='hidden listing was re-pinned';
  exception when raise_exception then null; end;
  begin
    insert into public.live_bid_holds(id,listing_id,buyer_id,livemode,round_started_at,amount_cents,fee_cents,destination)
    values(gen_random_uuid(),live_item,buyer,false,clock_timestamp(),10000,700,'acct_TakedownFixture');
    raise check_violation using message='hidden listing accepted a new card hold';
  exception when raise_exception then null; end;

  assert public.set_storefront_bid_messages(seller,bid_item,true);
  perform public.moderator_hide_listing(moderator,'mod@example.org',bid_item,'Unsafe auction');
  begin
    perform public.place_storefront_bid(buyer,bid_item,10000);
    raise check_violation using message='hidden timed listing accepted a new bid';
  exception when raise_exception then null; end;
  assert (public.prepare_storefront_preview_settlement(bid_item,false,null)).id is null;
  begin
    insert into public.sneaker_listings(seller_id,brand,us_size,photo_urls,listing_type,price_cents,status,
      storefront_starts_at,storefront_duration_seconds,ends_at,storefront_relisted_from)
    values(seller,'Jordan',9,array['/shot.webp'],'timed_auction',10000,'active',start_at,300,start_at+interval '5 minutes',bid_item);
    raise check_violation using message='hidden listing was relisted';
  exception when raise_exception then null; end;

  perform public.moderator_hide_listing(moderator,'mod@example.org',official,'Unsafe stock');
  begin
    perform public.reserve_official_live_checkout(buyer,official);
    raise check_violation using message='hidden Official Drop accepted a live checkout';
  exception when raise_exception then null; end;
  assert (select available_units=1 and enabled from public.official_inventory where listing_id=official);

  assert public.marketplace_listing_allows_new_trade(untouched,buyer);
  perform public.moderate_live_marketplace(moderator,'mod@example.org','ban_account','Fixture test',null,buyer,null);
  assert not public.marketplace_listing_allows_new_trade(untouched,buyer);
  assert public.marketplace_listing_allows_new_trade(untouched,other_user);
  begin
    perform public.reserve_manual_market_checkout(buyer,untouched,null,false,false);
    raise check_violation using message='banned buyer created a new checkout';
  exception when raise_exception then null; end;
end $$;
reset role;

set local role anon;
do $$
begin
  assert not has_function_privilege(current_user,'public.moderator_hide_listing(uuid,text,uuid,text)','execute');
  assert not exists(select 1 from public.sneaker_listings where id=md5('listing-mod-item')::uuid);
  assert public.marketplace_rotated_items('sneakers','all','FixtureTakedown',24,0) @> '[{"model_name":"Visible"}]';
  assert not (public.marketplace_rotated_items('sneakers','all','FixtureTakedown',24,0) @> '[{"model_name":"Managed timed"}]');
  assert not (public.home_independent_sneakers(50) @> '[{"model_name":"Pending history"}]');
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',md5('listing-mod-seller')::uuid::text,true);
do $$
begin
  assert not has_function_privilege(current_user,'public.moderator_hide_listing(uuid,text,uuid,text)','execute');
  assert not exists(select 1 from public.sneaker_listings where id=md5('listing-mod-item')::uuid);
  assert exists(select 1 from public.sneaker_listings where id=md5('listing-mod-visible')::uuid);
end $$;
select set_config('request.jwt.claim.sub',md5('listing-mod-other')::uuid::text,true);
do $$
declare listing uuid:=md5('listing-mod-timed')::uuid;
begin
  assert not (public.list_storefront_bid_inquiries(listing)->>'accepting')::boolean;
  begin
    perform public.send_storefront_bid_inquiry(listing,null,'Question from a stale page');
    raise check_violation using message='hidden listing accepted a new inquiry';
  exception when sqlstate 'PT409' then null; end;
end $$;
reset role;
rollback;
