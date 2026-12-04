-- Runs only on a disposable database after the admin controls migration.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  (md5('admin-controls-moderator')::uuid,'controls@example.org',now()),
  (md5('admin-controls-seller')::uuid,'controls-seller@example.org',now()),
  (md5('admin-controls-buyer')::uuid,'controls-buyer@example.org',now());
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_AdminControlsFixture'
  where id=md5('admin-controls-seller')::uuid;

set local role service_role;
do $$
declare
  actor uuid:=md5('admin-controls-moderator')::uuid;
  seller uuid:=md5('admin-controls-seller')::uuid;
  buyer uuid:=md5('admin-controls-buyer')::uuid;
  fixed_item uuid:=md5('admin-controls-fixed')::uuid;
  auction uuid:=md5('admin-controls-bid')::uuid;
  live_item uuid:=md5('admin-controls-live')::uuid;
  room uuid:=md5('admin-controls-room')::uuid;
  start_at timestamptz:=clock_timestamp()-interval '1 minute';
  copy_response jsonb;
  state jsonb;
  holding_order public.orders;
begin
  insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status)
  values(fixed_item,seller,'Admin original','Original pair',9,array['/fixture.webp'],'buy_now',10000,'active'),
    (live_item,seller,'Admin live','Live pair',9,array['/fixture.webp'],'live_auction',10000,'queued');
  insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,
    storefront_starts_at,storefront_duration_seconds,ends_at)
  values(auction,seller,'Admin auction','Auction pair',9,array['/fixture.webp'],'timed_auction',10000,'active',
    start_at,300,start_at+interval '5 minutes');

  begin
    perform public.admin_listing_control_state(buyer,'controls@example.org',fixed_item);
    raise check_violation using message='Unverified moderator read edit controls';
  exception when raise_exception then null; end;
  state:=public.admin_listing_control_state(actor,'controls@example.org',fixed_item);
  assert state @> '{"editScope":"fixed","canEnd":false}';
  assert public.admin_edit_listing(actor,'controls@example.org',fixed_item,'Correct price',state->>'revision',
    'Admin updated','Updated pair',12500,'Updated description') @> '{"saved":true}';
  assert (select brand='Admin updated' and model_name='Updated pair' and price_cents=12500 and description='Updated description'
    from public.sneaker_listings where id=fixed_item);
  assert exists(select 1 from public.marketplace_moderation_actions where listing_id=fixed_item
    and action='admin_edit_listing' and detail @> '{"oldPriceCents":10000,"newPriceCents":12500}');
  begin
    perform public.admin_edit_listing(actor,'controls@example.org',fixed_item,'Stale price',state->>'revision',
      'Admin updated','Updated pair',14500,'Stale description');
    raise check_violation using message='Stale admin editor overwrote listing';
  exception when raise_exception then null; end;
  holding_order:=public.reserve_manual_market_checkout(buyer,fixed_item,null,false,false);
  state:=public.admin_listing_control_state(actor,'controls@example.org',fixed_item);
  assert state @> '{"editScope":null,"canEnd":false}';
  begin
    perform public.admin_edit_listing(actor,'controls@example.org',fixed_item,'Order exists',state->>'revision',
      'Admin updated','Updated pair',14500,'Order exists');
    raise check_violation using message='Existing order was not protected';
  exception when raise_exception then null; end;
  assert exists(select 1 from public.orders where id=holding_order.id and status='pending' and amount_cents=12500);
  begin
    perform public.admin_end_listing_bid(actor,'controls@example.org',fixed_item,'Fixed listing');
    raise check_violation using message='Fixed listing was considered an open bid';
  exception when raise_exception then null; end;

  state:=public.admin_listing_control_state(actor,'controls@example.org',auction);
  assert state @> '{"editScope":"description","canEnd":true}';
  begin
    perform public.admin_edit_listing(actor,'controls@example.org',auction,'Invalid price change',state->>'revision',null,null,14000,'Edited copy');
    raise check_violation using message='Auction price was editable';
  exception when raise_exception then null; end;
  copy_response:=public.admin_edit_listing(actor,'controls@example.org',auction,'Correct typo',state->>'revision',null,null,null,'Corrected copy');
  assert copy_response @> '{"saved":true}';
  assert (select description='Corrected copy' and price_cents=10000 from public.sneaker_listings where id=auction);
  insert into public.bids(listing_id,bidder_id,amount_cents) values(auction,buyer,10000);
  update public.sneaker_listings set high_bidder_id=buyer,high_bid_cents=10000 where id=auction;
  state:=public.admin_listing_control_state(actor,'controls@example.org',auction);
  assert state @> '{"editScope":null,"canEnd":true}';
  assert public.admin_end_listing_bid(actor,'controls@example.org',auction,'Closed by an administrator') @> '{"alreadyClosed":false}';
  assert public.admin_end_listing_bid(actor,'controls@example.org',auction,'Repeat request') @> '{"alreadyClosed":true}';
  assert exists(select 1 from public.sneaker_listings where id=auction and high_bidder_id=buyer
    and high_bid_cents=10000 and moderated_at is not null);
  assert exists(select 1 from public.bids where listing_id=auction and bidder_id=buyer and amount_cents=10000);
  assert not exists(select 1 from public.orders where listing_id=auction);
  assert not exists(select 1 from public.storefront_preview_settlements where listing_id=auction);
  assert not public.marketplace_listing_allows_new_trade(auction,buyer);
  assert (select count(*)=1 from public.marketplace_moderation_actions where listing_id=auction and action='admin_end_bid');
  assert not exists(select 1 from public.marketplace_moderation_actions where listing_id=auction and action='hide_listing');

  insert into public.live_streams(id,seller_id,title,status) values(room,seller,'Admin controls test room','live');
  perform public.start_flash_bid(room,seller,live_item,30,10000);
  assert public.admin_end_listing_bid(actor,'controls@example.org',live_item,'Close the current bid') @> '{"alreadyClosed":false}';
  assert (select status='live' and pinned_listing_id is null from public.live_streams where id=room);
  assert (select moderated_at is not null and live_moderated_at is not null from public.sneaker_listings where id=live_item);

  assert not has_function_privilege('authenticated','public.admin_end_listing_bid(uuid,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('anon','public.admin_listing_control_state(uuid,text,uuid)','EXECUTE');
  -- The constraint extends the deployed vocabulary rather than replacing it.
  insert into public.marketplace_moderation_actions(actor_id,action,reason)
  values(actor,'warn_live','Audit fixture'),(actor,'set_timed_restriction','Audit fixture'),(actor,'lift_timed_restriction','Audit fixture');
end $$;
rollback;
