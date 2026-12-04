-- Disposable only. Apply 200000 after the moderation/takedown migrations.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  (md5('timed-restriction-admin')::uuid,'timed-admin@example.org',now()),
  (md5('timed-restriction-subject')::uuid,'timed-subject@example.org',now()),
  (md5('timed-restriction-other')::uuid,'timed-other@example.org',now()),
  (md5('timed-restriction-history')::uuid,'timed-history@example.org',now()),
  (md5('timed-restriction-host')::uuid,'timed-host@example.org',now());
update public.marketplace_profiles set seller_verified=true,has_payment_method=true
where id in (md5('timed-restriction-subject')::uuid,md5('timed-restriction-other')::uuid,
  md5('timed-restriction-history')::uuid,md5('timed-restriction-host')::uuid);
update public.marketplace_profiles set stripe_account_id='acct_TimedOther'
where id=md5('timed-restriction-other')::uuid;

-- Backward-compatible legacy records have no expiry.
insert into public.marketplace_account_moderation(user_id,account_banned_at,live_suspended_at)
values(md5('timed-restriction-history')::uuid,now()-interval '1 year',now()-interval '2 years');

set local role service_role;
do $$
declare
  moderator uuid:=md5('timed-restriction-admin')::uuid;
  actor uuid:=md5('timed-restriction-subject')::uuid;
  other_user uuid:=md5('timed-restriction-other')::uuid;
  host uuid:=md5('timed-restriction-host')::uuid;
  history uuid:=md5('timed-restriction-history')::uuid;
  live_room uuid:=md5('timed-restriction-room')::uuid;
  bid_listing uuid:=md5('timed-restriction-bid')::uuid;
  fixed_listing uuid:=md5('timed-restriction-fixed')::uuid;
  actor_listing uuid:=md5('timed-restriction-edit')::uuid;
  actor_open uuid:=md5('timed-restriction-open')::uuid;
  actor_old uuid:=md5('timed-restriction-old')::uuid;
  due_soon uuid:=md5('timed-restriction-due-soon')::uuid;
  due_later uuid:=md5('timed-restriction-due-later')::uuid;
  hidden_past uuid:=md5('timed-restriction-hidden-past')::uuid;
  dur text;
  response jsonb;
  ts timestamptz;
  until_time timestamptz;
  start_at timestamptz:=clock_timestamp()-interval '1 minute';
  purchase public.orders;
begin
  assert public.marketplace_account_is_banned(history);
  assert (public.marketplace_restriction_state(history)->'live') @> '{"active":true,"permanent":true,"expiresAt":null}';
  perform public.set_marketplace_timed_restriction(moderator,'timed-admin@example.org',history,'live','lift','Appeal resolved');
  assert public.marketplace_account_is_banned(history),'lifting live must not lift a full ban';
  assert not public.marketplace_user_live_restricted(history);

  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
  values(fixed_listing,other_user,'Jordan',9,array['/x.webp'],'buy_now',10000,'active'),
    (actor_listing,actor,'Jordan',9,array['/x.webp'],'buy_now',10000,'active');
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status,storefront_starts_at,
     storefront_duration_seconds,ends_at)
  values(bid_listing,other_user,'Jordan',9,array['/x.webp'],'timed_auction',10000,'active',start_at,300,start_at+interval '5 minutes');
  insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,
     storefront_starts_at,storefront_duration_seconds,ends_at)
  values
    (actor_open,actor,'Jordan','Already open',9,array['/x.webp'],'timed_auction',10000,'active',start_at,300,start_at+interval '5 minutes'),
    (actor_old,actor,'Jordan','Already closed',9,array['/x.webp'],'timed_auction',10000,'active',start_at,30,start_at+interval '30 seconds'),
    (due_soon,actor,'Jordan','In restriction window',9,array['/x.webp'],'timed_auction',10000,'active',
      start_at+interval '20 minutes',300,start_at+interval '25 minutes'),
    (due_later,actor,'Jordan','Outside restriction window',9,array['/x.webp'],'timed_auction',10000,'active',
      start_at+interval '2 hours',300,start_at+interval '125 minutes'),
    (hidden_past,actor,'Jordan','Stale suppressed fixture',9,array['/x.webp'],'timed_auction',10000,'active',
      start_at,300,start_at+interval '5 minutes');
  insert into public.live_streams(id,seller_id,title,status) values(live_room,host,'Test Room','live');

  begin
    perform public.set_marketplace_timed_restriction(actor,'timed-admin@example.org',host,'live','1h','Unauthorized');
    raise check_violation using message='ordinary actor was able to restrict a user';
  exception when raise_exception then null; end;
  begin
    perform public.set_marketplace_timed_restriction(moderator,'timed-admin@example.org',moderator,'live','1h','Self change');
    raise check_violation using message='admin restricted its own account';
  exception when raise_exception then null; end;
  begin
    perform public.set_marketplace_timed_restriction(moderator,'timed-admin@example.org',actor,'live','10s','Unsupported');
    raise check_violation using message='unsupported duration was accepted';
  exception when raise_exception then null; end;

  response:=public.set_marketplace_timed_restriction(moderator,'timed-admin@example.org',host,'live','1h','Broadcast policy');
  assert response @> '{"active":true,"changed":true,"permanent":false,"restriction":"live"}';
  assert response->'roomResults'->0 @> jsonb_build_object('roomId',live_room,'remotePending',true);
  assert (select status='ended' and moderation_ended_at is not null from public.live_streams where id=live_room);
  assert public.marketplace_user_live_restricted(host) and not public.marketplace_account_is_banned(host);
  begin
    insert into public.live_streams(seller_id,title) values(host,'Blocked');
    raise check_violation using message='timed restriction did not stop room creation';
  exception when raise_exception then null; end;

  insert into public.storefront_drop_deliveries(listing_id,seller_id,starts_at,ends_at,next_email_at)
  select id,seller_id,storefront_starts_at,ends_at,storefront_starts_at
    from public.sneaker_listings where id in (due_soon,due_later);
  response:=public.set_marketplace_timed_restriction(moderator,'timed-admin@example.org',actor,'trade','1h','Restrict upcoming drop');
  assert (response->>'suppressedDrops')::integer=1;
  assert public.storefront_start_is_suppressed(due_soon);
  assert not public.storefront_start_is_suppressed(due_later);
  assert (select email_state='skipped' and email_completed_at is not null and published_at is null
    and recognized_at is null and lease_token is null and lease_until is null
    from public.storefront_drop_deliveries where listing_id=due_soon),
    'Suppression must atomically drain the pending cron job without recording a publication';
  assert (select email_state='pending' from public.storefront_drop_deliveries where listing_id=due_later),
    'A scheduled drop outside the interval keeps its pending notice';
  assert not public.storefront_start_is_suppressed(actor_open),'Already-open bid should not be canceled by a listing restriction';
  assert public.marketplace_listing_allows_new_trade(actor_open,other_user);
  assert not public.marketplace_listing_allows_new_trade(due_soon,other_user);
  begin
    perform public.relist_storefront_bid(actor,actor_old,null,300);
    raise check_violation using message='trade-restricted seller relisted through a direct RPC';
  exception when raise_exception then null; end;

  for dur in select unnest(array['1h','24h','7d','1mo','1yr','permanent']) loop
    response:=public.set_marketplace_timed_restriction(moderator,'timed-admin@example.org',actor,'trade',dur,'Listing policy');
    ts:=(response->>'startedAt')::timestamptz; until_time:=(response->>'expiresAt')::timestamptz;
    assert until_time is not distinct from (case dur
      when '1h' then ts+interval '1 hour' when '24h' then ts+interval '24 hours' when '7d' then ts+interval '168 hours'
      when '1mo' then ((ts at time zone 'UTC')+interval '1 month') at time zone 'UTC'
      when '1yr' then ((ts at time zone 'UTC')+interval '1 year') at time zone 'UTC' else null end);
    assert exists(select 1 from public.marketplace_moderation_actions
      where id=(response->>'auditId')::uuid and actor_id=moderator and target_user_id=actor
        and action='set_timed_restriction' and reason='Listing policy' and detail @> jsonb_build_object('restriction','trade','duration',dur));
  end loop;
  assert public.marketplace_user_trade_restricted(actor);
  assert not public.marketplace_account_is_banned(actor);
  begin
    insert into public.sneaker_listings(seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
    values(actor,'Jordan',9,array['/x.webp'],'buy_now',10000,'active');
    raise check_violation using message='trade-restricted account created listing';
  exception when raise_exception then null; end;
  begin
    perform public.place_storefront_bid(actor,bid_listing,10000);
    raise check_violation using message='trade-restricted account placed a bid';
  exception when raise_exception then null; end;

  -- A listings/bidding restriction is not an account-wide buying ban.
  purchase:=public.reserve_manual_market_checkout(actor,fixed_listing,null,false,false);
  assert purchase.id is not null;
  update public.orders set status='paid' where id=purchase.id;
  perform public.set_marketplace_timed_restriction(moderator,'timed-admin@example.org',actor,'account','24h','Account policy');
  assert public.marketplace_account_is_banned(actor) and public.marketplace_user_trade_restricted(actor);
  begin
    perform public.reserve_manual_market_checkout(other_user,actor_listing,null,false,false);
    raise check_violation using message='fully banned seller accepted new checkout';
  exception when raise_exception then null; end;
  assert exists(select 1 from public.orders where id=purchase.id and status='paid');
  perform public.moderate_live_marketplace(moderator,'timed-admin@example.org','ban_account','Legacy permanent action',null,actor,null);
  assert (public.marketplace_restriction_state(actor)->'account') @> '{"active":true,"permanent":true}';
  perform public.moderate_live_marketplace(moderator,'timed-admin@example.org','unban_account','Legacy lift',null,actor,null);
  assert not public.marketplace_account_is_banned(actor);
  assert public.marketplace_user_trade_restricted(actor),'legacy lift must not change trade restriction';
  perform public.set_marketplace_timed_restriction(moderator,'timed-admin@example.org',actor,'account','1h','Final test state');
end $$;
reset role;

set local role anon;
do $$
begin
  assert not has_function_privilege(current_user,'public.set_marketplace_timed_restriction(uuid,text,uuid,text,text,text)','execute');
  assert not has_function_privilege(current_user,'public.marketplace_restriction_state(uuid)','execute');
  assert not has_function_privilege(current_user,'public.my_marketplace_restrictions()','execute');
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',md5('timed-restriction-subject')::uuid::text,true);
do $$
declare paid uuid;
begin
  assert not has_function_privilege(current_user,'public.set_marketplace_timed_restriction(uuid,text,uuid,text,text,text)','execute');
  assert not has_function_privilege(current_user,'public.marketplace_restriction_state(uuid)','execute');
  assert public.my_marketplace_restrictions() @> '{"trade":{"active":true},"account":{"active":true}}';
  assert (select account_banned and not live_suspended from public.my_marketplace_moderation());
  begin
    perform public.change_my_username('bypass_test');
    raise check_violation using message='raw username RPC bypassed full ban';
  exception when raise_exception then null; end;
  select id into paid from public.orders where buyer_id=auth.uid() and status='paid';
  assert paid is not null;
  insert into public.order_messages(order_id,author_id,body) values(paid,auth.uid(),'Support for my existing order');
end $$;
reset role;

-- Direct fixture for a drop whose original start has already passed; in the
-- real transition its suppression marker was saved while the start was future.
insert into public.marketplace_suppressed_storefront_starts(listing_id,suppressed_at)
values(md5('timed-restriction-hidden-past')::uuid,now()-interval '3 minutes');
insert into public.storefront_drop_deliveries(listing_id,seller_id,starts_at,ends_at,next_email_at)
select id,seller_id,storefront_starts_at,ends_at,storefront_starts_at
from public.sneaker_listings where id=md5('timed-restriction-hidden-past')::uuid;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$
begin
  assert not exists(select 1 from public.sneaker_listings where id=md5('timed-restriction-hidden-past')::uuid),
    'A suppressed listing must stay hidden after its original start';
  assert not (public.marketplace_rotated_items('sneakers','all','Stale suppressed fixture',10,0) @> '[{"model_name":"Stale suppressed fixture"}]');
end $$;
reset role;

-- Model aged timestamps without waiting for a real timer or changing the clock.
update public.marketplace_account_moderation
set account_banned_at=now()-interval '2 hours',account_banned_until=now()-interval '1 hour',
  trade_restricted_at=now()-interval '2 hours',trade_restricted_until=now()-interval '1 hour'
where user_id=md5('timed-restriction-subject')::uuid;
update public.marketplace_account_moderation
set live_suspended_at=now()-interval '2 hours',live_suspended_until=now()-interval '1 hour'
where user_id=md5('timed-restriction-host')::uuid;

set local role authenticated;
select set_config('request.jwt.claim.sub',md5('timed-restriction-subject')::uuid::text,true);
do $$
begin
  assert public.my_marketplace_restrictions() @> '{"account":{"active":false,"permanent":false},"trade":{"active":false,"permanent":false}}';
  assert (select not account_banned from public.my_marketplace_moderation());
  perform public.change_my_username('reinstated_test');
end $$;
reset role;
set local role service_role;
do $$
declare actor uuid:=md5('timed-restriction-subject')::uuid;
  host uuid:=md5('timed-restriction-host')::uuid;
  scheduled uuid:=md5('timed-restriction-due-soon')::uuid;
  released uuid;
begin
  assert not public.marketplace_user_trade_restricted(actor);
  assert public.storefront_start_is_suppressed(scheduled),'Expiration must not revive the stale clock';
  assert not exists(select 1 from public.claim_storefront_scheduled_drops(16)
    where listing_id=md5('timed-restriction-hidden-past')::uuid),'A suppressed drop must not announce publication';
  released:=public.relist_storefront_bid(actor,scheduled,null,300);
  assert (select storefront_relisted_from=scheduled and storefront_starts_at<=clock_timestamp()
      and storefront_duration_seconds=300 from public.sneaker_listings where id=released);
  assert not public.storefront_start_is_suppressed(released);

  assert not public.marketplace_user_live_restricted(host);
  insert into public.live_streams(seller_id,title) values(host,'Eligible again');
  insert into public.sneaker_listings(seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
  values(actor,'Jordan',9,array['/x.webp'],'buy_now',10000,'active');
  perform public.place_storefront_bid(actor,md5('timed-restriction-bid')::uuid,10000);
end $$;
reset role;
rollback;
