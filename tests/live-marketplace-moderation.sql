begin;
-- The disposable Supabase Auth fixture omits this real Auth column.
alter table auth.users add column if not exists email_confirmed_at timestamptz;
insert into auth.users(id,email,email_confirmed_at) values
  (md5('mod-admin')::uuid,'moderator@example.test',clock_timestamp()),
  (md5('mod-host')::uuid,'host@example.test',clock_timestamp()),
  (md5('mod-buyer')::uuid,'buyer@example.test',clock_timestamp());

do $$
begin
  assert not has_function_privilege('authenticated','public.moderate_live_marketplace(uuid,text,text,text,uuid,uuid,bigint)','EXECUTE');
  assert not has_function_privilege('anon','public.confirm_marketplace_stream_end(uuid,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.moderation_close_live_room(uuid)','EXECUTE');
  assert not has_table_privilege('authenticated','public.marketplace_account_moderation','SELECT');
  assert not has_table_privilege('authenticated','public.marketplace_live_chat_mutes','SELECT');
  assert not has_table_privilege('authenticated','public.marketplace_moderation_actions','SELECT');
end $$;

set local role service_role;
do $$
declare
  actor uuid:=md5('mod-admin')::uuid;
  host uuid:=md5('mod-host')::uuid;
  buyer uuid:=md5('mod-buyer')::uuid;
  room uuid:=md5('mod-room')::uuid;
  pending_item uuid:=md5('mod-protected')::uuid;
  open_item uuid:=md5('mod-open')::uuid;
  public_item uuid:=md5('mod-public-item')::uuid;
  purchase uuid:=md5('mod-existing-order')::uuid;
  existing_hold uuid:=md5('mod-protected-hold')::uuid;
  releasable_hold uuid:=md5('mod-releasable-hold')::uuid;
  email text:='moderator@example.test';
  r jsonb;
  bid_a bigint;
  bid_b bigint;
  msg bigint;
  round_time timestamptz:=clock_timestamp()-interval '2 minutes';
begin
  update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_ModerationHost' where id=host;
  insert into public.live_streams(id,seller_id,title,status) values(room,host,'Moderation Fixture','preparing');
  assert public.start_marketplace_live_room(room,host);
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,status,stream_id,
    price_cents,ends_at,high_bid_cents,high_bidder_id,live_auto_payment,live_round_started_at) values
    (pending_item,host,'Nike',9,array['/fixture.webp'],'live_auction','active',room,
      5000,round_time+interval '30 seconds',5000,buyer,true,round_time),
    (open_item,host,'Nike',9,array['/fixture.webp'],'live_auction','active',room,
      6000,clock_timestamp()+interval '1 minute',6000,buyer,true,round_time),
    (public_item,host,'Nike',9,array['/fixture.webp'],'buy_now','active',null,7000,null,null,null,false,null);
  update public.live_streams set pinned_listing_id=open_item where id=room;

  insert into public.bids(listing_id,bidder_id,amount_cents,created_at) values(pending_item,buyer,5000,clock_timestamp()) returning id into bid_a;
  insert into public.bids(listing_id,bidder_id,amount_cents,created_at) values(open_item,buyer,6000,clock_timestamp()) returning id into bid_b;
  insert into public.live_bid_payment_snapshots(bid_id,buyer_id,livemode,consent_id,customer_id,payment_method_id,shipping) values
    (bid_a,buyer,false,md5('mod-consent')::uuid,'cus_ModerationBuyer','pm_ModerationBuyer','{"name":"Fixture"}'),
    (bid_b,buyer,false,md5('mod-consent')::uuid,'cus_ModerationBuyer','pm_ModerationBuyer','{"name":"Fixture"}');
  insert into public.live_bid_holds(id,listing_id,buyer_id,livemode,round_started_at,amount_cents,fee_cents,
    destination,stripe_intent_id,bid_id) values
    (existing_hold,pending_item,buyer,false,round_time,5000,350,'acct_ModerationHost','pi_ProtectedFixture',bid_a),
    (releasable_hold,open_item,buyer,false,round_time,6000,420,'acct_ModerationHost','pi_AbandonedFixture',bid_b);
  insert into public.orders(id,listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
    checkout_expires_at,payment_livemode,stripe_payment_intent_id)
    values(purchase,pending_item,buyer,host,5000,350,'acct_ModerationHost',clock_timestamp()+interval '5 minutes',false,'pi_ProtectedFixture');
  insert into public.live_auction_payments(order_id,bid_id) values(purchase,bid_a);
  assert exists(select 1 from public.list_due_automatic_live_winners(false) d where d.listing_id=pending_item);

  insert into public.live_chat(stream_id,author_id,body) values(room,buyer,'Sample chat message') returning id into msg;
  begin
    perform public.moderate_live_marketplace(buyer,email,'force_end','Impersonation fixture',room);
    raise check_violation using message='Auth identity was not verified';
  exception when raise_exception then null; end;
  begin
    perform public.moderate_live_marketplace(actor,email,'ban_account','Self ban fixture',null,actor);
    raise check_violation using message='Administrator could ban their own account';
  exception when raise_exception then null; end;
  r:=public.moderate_live_marketplace(actor,email,'delete_chat','Chat rule fixture',room,null,msg);
  assert r->>'removedMessageId'=msg::text and not exists(select 1 from public.live_chat where id=msg);
  r:=public.moderate_live_marketplace(actor,email,'mute_chat','Chat rule fixture',room,buyer);
  begin
    insert into public.live_chat(stream_id,author_id,body) values(room,buyer,'Muted attempt');
    raise check_violation using message='Muted room member was allowed to post';
  exception when sqlstate 'PT403' then null; end;
  r:=public.moderate_live_marketplace(actor,email,'unmute_chat','Removed mute fixture',room,buyer);
  insert into public.live_chat(stream_id,author_id,body) values(room,buyer,'Message after mute removed');

  r:=public.moderate_live_marketplace(actor,email,'force_end','Unsafe room fixture',room);
  assert (r->>'changed')::boolean and (r->'roomResults'->0->>'protectedOrders')::integer=1
    and (r->'roomResults'->0->>'remotePending')::boolean;
  assert r->'roomResults'->0->'releaseListingIds' @> to_jsonb(array[open_item]);
  assert exists(select 1 from public.live_streams where id=room and status='ended' and pinned_listing_id is null
    and moderation_ended_at is not null and moderation_stream_ended_at is null);
  assert exists(select 1 from public.sneaker_listings where id=open_item and status='queued'
    and high_bidder_id is null and live_moderated_at is not null and not live_auto_payment);
  assert exists(select 1 from public.bids where id=bid_b and bidder_id=buyer),'Existing bid evidence was removed';
  assert exists(select 1 from public.sneaker_listings where id=pending_item and status='active'
    and high_bidder_id=buyer and high_bid_cents=5000 and live_auto_payment and live_moderated_at is not null);
  assert exists(select 1 from public.orders where id=purchase and status='pending' and stripe_payment_intent_id='pi_ProtectedFixture');
  assert not exists(select 1 from public.orders where listing_id=open_item);
  assert not exists(select 1 from public.claim_live_winner_payment(pending_item,false)),'New live capture claim issued';
  assert not exists(select 1 from public.list_due_automatic_live_winners(false) d where d.listing_id=pending_item);
  assert public.claim_releasable_live_bid_hold(releasable_hold,false),'Unfunded room hold could not be released';
  assert not public.claim_releasable_live_bid_hold(existing_hold,false),'Established order hold was released by force end';
  assert not public.start_marketplace_live_room(room,host),'Stale seller restarted forced room';
  begin
    insert into public.live_chat(stream_id,author_id,body) values(room,host,'Closed room attempt');
    raise check_violation using message='Ended room accepted chat';
  exception when sqlstate 'PT403' then null; end;

  r:=public.moderate_live_marketplace(actor,email,'force_end','Retry verified room close',room);
  assert not (r->>'changed')::boolean and (r->'roomResults'->0->>'remotePending')::boolean
    and (r->'roomResults'->0->>'protectedOrders')::integer=1;
  assert public.confirm_marketplace_stream_end(actor,email,room,'Stream confirmation fixture');
  assert not public.confirm_marketplace_stream_end(actor,email,room,'Stream confirmation replay');
  assert public.set_live_winner_payment(purchase,'pi_ProtectedFixture',5000,false,'paid',null),
    'The existing pre-moderation payment could not reconcile via its existing signed path';
  assert exists(select 1 from public.orders where id=purchase and status='awaiting_shipment');

  r:=public.moderate_live_marketplace(actor,email,'suspend_live','Suspension fixture',null,host);
  begin
    insert into public.live_streams(seller_id,title) values(host,'Suspended attempt');
    raise check_violation using message='Suspended host created a new room';
  exception when raise_exception then null; end;
  r:=public.moderate_live_marketplace(actor,email,'restore_live','Restored live privilege',null,host);
  insert into public.live_streams(seller_id,title) values(host,'Restored fixture') returning id into room;
  r:=public.moderate_live_marketplace(actor,email,'ban_account','Ban fixture',null,host);
  assert public.marketplace_account_is_banned(host);
  assert exists(select 1 from public.live_streams where id=room and status='ended');
  assert not has_table_privilege(current_user,'public.marketplace_moderation_actions','UPDATE');
end $$;
reset role;

set local role anon;
do $$
begin
  assert not exists(select 1 from public.sneaker_listings where id=md5('mod-public-item')::uuid),
    'Banned seller active listing leaked to public';
end $$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',md5('mod-buyer')::uuid::text,true);
do $$
begin
  assert exists(select 1 from public.orders where id=md5('mod-existing-order')::uuid and status='awaiting_shipment'),
    'Buyer lost access to an established paid order';
end $$;
rollback;
