begin;
set local lock_timeout='5s';

alter table public.live_streams
  add column moderation_ended_at timestamptz,
  add column moderation_stream_ended_at timestamptz,
  add constraint marketplace_moderated_stream_state check (
    (moderation_ended_at is null and moderation_stream_ended_at is null)
    or (moderation_ended_at is not null and status='ended' and
      (moderation_stream_ended_at is null or moderation_stream_ended_at>=moderation_ended_at))
  );
alter table public.sneaker_listings add column live_moderated_at timestamptz;

create table public.marketplace_account_moderation (
  user_id uuid primary key references public.marketplace_profiles(id) on delete cascade,
  account_banned_at timestamptz,
  live_suspended_at timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);
create table public.marketplace_live_chat_mutes (
  room_id uuid not null references public.live_streams(id) on delete cascade,
  user_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  muted_at timestamptz not null default clock_timestamp(),
  primary key(room_id,user_id)
);
create table public.marketplace_moderation_actions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  action text not null check (action in ('force_end','stream_end_confirmed','delete_chat',
    'mute_chat','unmute_chat','suspend_live','restore_live','ban_account','unban_account','hide_listing','restore_listing')),
  room_id uuid,
  target_user_id uuid,
  message_id bigint,
  listing_id uuid,
  reason text not null check (char_length(btrim(reason)) between 3 and 500 and reason !~ '[[:cntrl:]]'),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail)='object' and octet_length(detail::text)<=4096),
  created_at timestamptz not null default clock_timestamp()
);
create index marketplace_moderation_audit_room on public.marketplace_moderation_actions(room_id,created_at desc);
create index marketplace_moderation_audit_target on public.marketplace_moderation_actions(target_user_id,created_at desc);
alter table public.marketplace_account_moderation enable row level security;
alter table public.marketplace_live_chat_mutes enable row level security;
alter table public.marketplace_moderation_actions enable row level security;
revoke all on public.marketplace_account_moderation,public.marketplace_live_chat_mutes,
  public.marketplace_moderation_actions from public,anon,authenticated,service_role;
grant select on public.marketplace_account_moderation,public.marketplace_live_chat_mutes to service_role;
grant select,insert on public.marketplace_moderation_actions to service_role;

create function public.reject_moderation_audit_change() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  raise exception 'Moderation audit records are append-only';
end $$;
revoke all on function public.reject_moderation_audit_change() from public,anon,authenticated,service_role;
create trigger marketplace_moderation_audit_immutable
  before update or delete on public.marketplace_moderation_actions
  for each row execute function public.reject_moderation_audit_change();

-- The app verifies the authenticated user against its configured ADMIN_EMAIL.
-- RPCs additionally verify the same actor/address against the Auth record, and
-- are never exposed to client roles; there is no email parameter from the browser.
create function public.require_marketplace_moderator(p_actor uuid,p_admin_email text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_actor is null or nullif(btrim(p_admin_email),'') is null or not exists(
    select 1 from auth.users u where u.id=p_actor
      and lower(u.email)=lower(btrim(p_admin_email))
      and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null
  ) then raise exception 'Administrator authorization is required'; end if;
end $$;

create function public.marketplace_account_is_banned(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.marketplace_account_moderation a
    where a.user_id=p_user and a.account_banned_at is not null)
$$;
create function public.my_marketplace_moderation()
returns table(account_banned boolean,live_suspended boolean)
language sql stable security definer set search_path='' as $$
  select public.marketplace_account_is_banned((select auth.uid())),
    exists(select 1 from public.marketplace_account_moderation a
      where a.user_id=(select auth.uid()) and a.live_suspended_at is not null)
$$;
create function public.marketplace_listing_seller_visible(p_listing uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.sneaker_listings l where l.id=p_listing and
    (l.status='sold' or l.seller_id=(select auth.uid()) or not public.marketplace_account_is_banned(l.seller_id)))
$$;
revoke all on function public.require_marketplace_moderator(uuid,text),
  public.marketplace_account_is_banned(uuid),public.my_marketplace_moderation(),
  public.marketplace_listing_seller_visible(uuid) from public,anon,authenticated,service_role;
grant execute on function public.require_marketplace_moderator(uuid,text),
  public.marketplace_account_is_banned(uuid) to service_role;
grant execute on function public.my_marketplace_moderation() to authenticated;
grant execute on function public.marketplace_listing_seller_visible(uuid) to anon,authenticated;

create policy marketplace_banned_seller_visibility on public.sneaker_listings as restrictive
  for select to anon,authenticated using(public.marketplace_listing_seller_visible(id));
create policy marketplace_banned_listing_update on public.sneaker_listings as restrictive
  for update to authenticated using(not (select account_banned from public.my_marketplace_moderation()))
  with check(not (select account_banned from public.my_marketplace_moderation()));
create policy marketplace_banned_listing_delete on public.sneaker_listings as restrictive
  for delete to authenticated using(not (select account_banned from public.my_marketplace_moderation()));
create policy marketplace_banned_photo_insert on storage.objects as restrictive
  for insert to authenticated with check(bucket_id<>'sneaker-photos' or not (select account_banned from public.my_marketplace_moderation()));
create policy marketplace_banned_photo_update on storage.objects as restrictive
  for update to authenticated using(bucket_id<>'sneaker-photos' or not (select account_banned from public.my_marketplace_moderation()))
  with check(bucket_id<>'sneaker-photos' or not (select account_banned from public.my_marketplace_moderation()));
create policy marketplace_banned_photo_delete on storage.objects as restrictive
  for delete to authenticated using(bucket_id<>'sneaker-photos' or not (select account_banned from public.my_marketplace_moderation()));

create function public.guard_marketplace_bid_inquiry_sender() returns trigger
language plpgsql security definer set search_path='' as $$
declare parties soldkicks_bid_inquiries_private.threads;
begin
  select * into parties from soldkicks_bid_inquiries_private.threads where id=new.thread_id;
  if public.marketplace_account_is_banned(new.author_id) or public.marketplace_account_is_banned(parties.seller_id)
    or public.marketplace_account_is_banned(parties.buyer_id) then
    raise exception using errcode='PT403',message='New listing messages are unavailable for this account.';
  end if;
  return new;
end $$;
revoke all on function public.guard_marketplace_bid_inquiry_sender() from public,anon,authenticated,service_role;
create trigger marketplace_bid_inquiry_sender_guard before insert on soldkicks_bid_inquiries_private.messages
  for each row execute function public.guard_marketplace_bid_inquiry_sender();

create function public.guard_marketplace_live_chat_sender() returns trigger
language plpgsql security definer set search_path='' as $$
declare room public.live_streams;
begin
  -- The room lock serializes the write against moderation close and mute.
  select * into room from public.live_streams where id=new.stream_id for share;
  if room.id is null or room.status<>'live' or room.moderation_ended_at is not null
    or public.marketplace_account_is_banned(new.author_id) then
    raise exception using errcode='PT403',message='Live chat is unavailable.';
  end if;
  if exists(select 1 from public.marketplace_live_chat_mutes m where m.room_id=new.stream_id and m.user_id=new.author_id) then
    raise exception using errcode='PT403',message='You are muted in this live room.';
  end if;
  return new;
end $$;
revoke all on function public.guard_marketplace_live_chat_sender() from public,anon,authenticated,service_role;
create trigger marketplace_live_chat_sender_guard before insert on public.live_chat
  for each row execute function public.guard_marketplace_live_chat_sender();

create function public.ensure_marketplace_live_access(p_user uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  -- Serialize new room creation/start with the same profile lock used by bans.
  perform 1 from public.marketplace_profiles where id=p_user for update;
  if not found or exists(select 1 from public.marketplace_account_moderation a where a.user_id=p_user
    and (a.account_banned_at is not null or a.live_suspended_at is not null)) then
    raise exception 'Your account cannot broadcast. Contact SoldKicks support.';
  end if;
end $$;
create function public.guard_marketplace_room_create() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.ensure_marketplace_live_access(new.seller_id);
  return new;
end $$;
create trigger marketplace_room_create_guard before insert on public.live_streams
  for each row execute function public.guard_marketplace_room_create();
create function public.start_marketplace_live_room(p_room uuid,p_seller uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform public.ensure_marketplace_live_access(p_seller);
  update public.live_streams set status='live' where id=p_room and seller_id=p_seller
    and status in ('preparing','live') and moderation_ended_at is null;
  return found;
end $$;
revoke all on function public.ensure_marketplace_live_access(uuid),public.guard_marketplace_room_create(),
  public.start_marketplace_live_room(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.start_marketplace_live_room(uuid,uuid) to service_role;

-- A stopped unpaid listing can be used in a different room in a new auction.
-- Existing paid/processing orders and their winning fields are never reset here.
create function public.reset_live_moderation_on_new_round() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.live_moderated_at is not null and old.listing_type='live_auction' and old.status='queued'
     and new.status='active' and new.stream_id is not null and new.stream_id is distinct from old.stream_id then
    new.live_moderated_at:=null;
  end if;
  return new;
end $$;
revoke all on function public.reset_live_moderation_on_new_round() from public,anon,authenticated,service_role;
create trigger marketplace_live_moderation_new_round before update on public.sneaker_listings
  for each row execute function public.reset_live_moderation_on_new_round();

-- Internal only: lock order is room -> listing, matching the bid/pin path.
-- Never calls finish_live_room/end_flash_bid, which could award a winner.
create function public.moderation_close_live_room(p_room uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  room public.live_streams;
  item public.sneaker_listings;
  release_ids uuid[]:=array[]::uuid[];
  at_time timestamptz:=clock_timestamp();
  orders_for_listing integer;
  protected_orders integer:=0;
begin
  select * into room from public.live_streams where id=p_room for update;
  if room.id is null then raise exception 'Live Room not found'; end if;
  if room.status='ended' then
    if room.moderation_ended_at is not null then
      select count(*)::integer into protected_orders from public.orders o
        join public.sneaker_listings l on l.id=o.listing_id and l.stream_id=room.id
        where o.status not in ('expired','failed','cancelled');
    end if;
    return jsonb_build_object('roomId',room.id,'remotePending',room.moderation_ended_at is not null
      and room.moderation_stream_ended_at is null,'alreadyRemoteEnded',room.moderation_stream_ended_at is not null,
      'releaseListingIds',release_ids,'protectedOrders',protected_orders,'changed',false);
  end if;

  for item in select * from public.sneaker_listings
    where stream_id=room.id and listing_type='live_auction' and status in ('active','sold')
    order by id for update
  loop
    select count(*)::integer into orders_for_listing from public.orders o
      where o.listing_id=item.id and o.status not in ('expired','failed','cancelled');
    protected_orders:=protected_orders+orders_for_listing;
    if item.status='active' and orders_for_listing=0 then
      update public.sneaker_listings set status='queued',stream_id=null,ends_at=null,high_bidder_id=null,
        high_bid_cents=null,live_auto_payment=false,live_round_started_at=null,
        live_moderated_at=coalesce(live_moderated_at,at_time) where id=item.id;
      release_ids:=array_append(release_ids,item.id);
    elsif item.status='active' then
      -- Stop new capture claims, but preserve the original Stripe order for
      -- webhook reconciliation, existing checkout, support and refunds.
      update public.sneaker_listings set live_moderated_at=coalesce(live_moderated_at,at_time) where id=item.id;
    end if;
  end loop;
  update public.live_streams set status='ended',pinned_listing_id=null,moderation_ended_at=at_time where id=room.id;
  return jsonb_build_object('roomId',room.id,'remotePending',true,'alreadyRemoteEnded',false,
    'releaseListingIds',release_ids,'protectedOrders',protected_orders,'changed',true);
end $$;
revoke all on function public.moderation_close_live_room(uuid) from public,anon,authenticated,service_role;

create function public.moderate_live_marketplace(
  p_actor uuid,p_admin_email text,p_action text,p_reason text,
  p_room uuid default null,p_target uuid default null,p_message bigint default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item public.live_chat;
  room_record public.live_streams;
  room_updates jsonb:='[]'::jsonb;
  moderation_id uuid;
  target uuid:=p_target;
  actual_room uuid:=p_room;
  affected boolean:=false;
  moment timestamptz:=clock_timestamp();
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  if p_reason is null or char_length(btrim(p_reason)) not between 3 and 500 or p_reason ~ '[[:cntrl:]]' then
    raise exception 'Enter a moderation reason (3 to 500 characters)';
  end if;
  case p_action
  when 'force_end' then
    room_updates:=jsonb_build_array(public.moderation_close_live_room(p_room));
    select seller_id into target from public.live_streams where id=p_room;
    affected:=coalesce((room_updates->0->>'changed')::boolean,false);
  when 'delete_chat' then
    select * into item from public.live_chat where id=p_message for update;
    if item.id is null or (p_room is not null and p_room is distinct from item.stream_id) then
      raise exception 'Message not found in this room';
    end if;
    target:=item.author_id;
    actual_room:=item.stream_id;
    delete from public.live_chat where id=item.id;
    affected:=true;
  when 'mute_chat', 'unmute_chat' then
    select * into room_record from public.live_streams where id=p_room for update;
    if room_record.id is null or p_target is null or p_target=p_actor or
      not exists(select 1 from public.marketplace_profiles where id=p_target) then
      raise exception 'Choose a valid room and a user other than yourself';
    end if;
    if p_action='mute_chat' then
      if room_record.status<>'live' then raise exception 'This live room is closed'; end if;
      insert into public.marketplace_live_chat_mutes(room_id,user_id) values(p_room,p_target) on conflict do nothing;
      affected:=found;
    else
      delete from public.marketplace_live_chat_mutes where room_id=p_room and user_id=p_target;
      affected:=found;
    end if;
  when 'suspend_live','restore_live','ban_account','unban_account' then
    if p_target is null or p_target=p_actor then raise exception 'Choose an account other than your own'; end if;
    perform 1 from public.marketplace_profiles where id=p_target for update;
    if not found then raise exception 'Account not found'; end if;
    insert into public.marketplace_account_moderation(user_id) values(p_target) on conflict do nothing;
    update public.marketplace_account_moderation set
      account_banned_at=case p_action when 'ban_account' then coalesce(account_banned_at,moment)
        when 'unban_account' then null else account_banned_at end,
      live_suspended_at=case p_action when 'suspend_live' then coalesce(live_suspended_at,moment)
        when 'restore_live' then null else live_suspended_at end,
      updated_at=moment where user_id=p_target;
    affected:=true;
    if p_action in ('suspend_live','ban_account') then
      for room_record in select * from public.live_streams where seller_id=p_target and
        (status<>'ended' or (moderation_ended_at is not null and moderation_stream_ended_at is null))
        order by id
      loop
        room_updates:=room_updates||jsonb_build_array(public.moderation_close_live_room(room_record.id));
      end loop;
    end if;
  else raise exception 'Unknown moderation action';
  end case;
  insert into public.marketplace_moderation_actions(actor_id,action,room_id,target_user_id,message_id,reason,detail)
    values(p_actor,p_action,actual_room,target,p_message,btrim(p_reason),
      jsonb_build_object('changed',affected,'roomCount',jsonb_array_length(room_updates)))
    returning id into moderation_id;
  return jsonb_build_object('auditId',moderation_id,'roomResults',room_updates,
    'changed',affected,'removedMessageId',case when p_action='delete_chat' then p_message::text end);
end $$;

create function public.confirm_marketplace_stream_end(
  p_actor uuid,p_admin_email text,p_room uuid,p_reason text
) returns boolean language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  update public.live_streams set moderation_stream_ended_at=clock_timestamp()
    where id=p_room and status='ended' and moderation_ended_at is not null and moderation_stream_ended_at is null
    returning seller_id into target;
  if not found then return false; end if;
  insert into public.marketplace_moderation_actions(actor_id,action,room_id,target_user_id,reason)
    values(p_actor,'stream_end_confirmed',p_room,target,btrim(p_reason));
  return true;
end $$;
revoke all on function public.moderate_live_marketplace(uuid,text,text,text,uuid,uuid,bigint),
  public.confirm_marketplace_stream_end(uuid,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.moderate_live_marketplace(uuid,text,text,text,uuid,uuid,bigint),
  public.confirm_marketplace_stream_end(uuid,text,uuid,text) to service_role;

-- Exact existing live-payment functions plus the narrow moderation blocker.
create or replace function public.list_due_automatic_live_winners(p_mode boolean)
returns table(listing_id uuid) language sql volatile set search_path='' as $$
  select s.id from public.sneaker_listings s
  join lateral (
    select b.id from public.bids b
    where b.listing_id=s.id and b.bidder_id=s.high_bidder_id and b.amount_cents=s.high_bid_cents
      and b.created_at>=coalesce(s.live_round_started_at,'-infinity'::timestamptz)
    order by b.id desc limit 1
  ) winner on true
  join public.live_bid_payment_snapshots a on a.bid_id=winner.id and a.livemode=p_mode
  join public.live_bid_holds h on h.bid_id=winner.id and h.livemode=p_mode and h.released_at is null
  left join public.live_auction_payments p on p.bid_id=winner.id
  where s.live_auto_payment and s.listing_type='live_auction' and s.status='active' and s.live_moderated_at is null
    and s.ends_at<=clock_timestamp() and s.ends_at>clock_timestamp()-interval '12 hours'
    and (p.order_id is null or p.state='processing' and p.lease_until<=clock_timestamp())
  order by s.ends_at asc limit 20;
$$;

create or replace function public.claim_live_winner_payment(p_listing uuid,p_mode boolean)
returns table(order_id uuid,bid_id bigint,amount_cents integer,fee_cents integer,stripe_account_id text,
  buyer_customer text,buyer_payment_method text,shipping jsonb,intent_id text,state text,claimed boolean)
language plpgsql set search_path='' as $$
declare item public.sneaker_listings; b public.bids; a public.live_bid_payment_snapshots;
        o public.orders; p public.live_auction_payments; h public.live_bid_holds; now_at timestamptz:=clock_timestamp();
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or not item.live_auto_payment or item.is_official or item.listing_type<>'live_auction' or item.live_moderated_at is not null
     or item.status not in ('active','sold') or item.ends_at is null or item.ends_at>now_at
     or item.high_bidder_id is null or item.high_bidder_id=item.seller_id then return; end if;
  select bb.* into b from public.bids bb where bb.listing_id=item.id and bb.bidder_id=item.high_bidder_id
    and bb.amount_cents=item.high_bid_cents and bb.created_at>=coalesce(item.live_round_started_at,'-infinity'::timestamptz)
    order by bb.id desc limit 1;
  if b.id is null then return; end if;
  select * into a from public.live_bid_payment_snapshots as s where s.bid_id=b.id
    and s.livemode=p_mode and s.buyer_id=item.high_bidder_id;
  if a.bid_id is null then return; end if;
  select * into h from public.live_bid_holds where live_bid_holds.bid_id=b.id and livemode=p_mode
    and released_at is null and round_started_at=item.live_round_started_at;
  if h.id is null or h.stripe_intent_id is null or h.amount_cents<>b.amount_cents then return; end if;
  select ap.* into p from public.live_auction_payments as ap where ap.bid_id=b.id for update;
  if p.order_id is null then
    -- Never create a PaymentIntent alongside a preexisting manual checkout.
    if item.status<>'active' or exists(select 1 from public.orders oo where oo.listing_id=item.id and oo.status<>'expired') then return; end if;
    o:=public.reserve_market_checkout(item.high_bidder_id,item.id,null,p_mode,false);
    if o.is_official or o.buyer_id<>item.high_bidder_id or o.amount_cents<>b.amount_cents
       or o.status<>'pending' or o.stripe_session_id is not null or o.fee_cents<>h.fee_cents
       or o.stripe_account_id<>h.destination then raise exception 'Automatic auction order does not match the winner'; end if;
    update public.orders set stripe_payment_intent_id=h.stripe_intent_id where id=o.id returning * into o;
    insert into public.live_auction_payments(order_id,bid_id,lease_until) values(o.id,b.id,now_at) returning * into p;
  else
    select * into o from public.orders where id=p.order_id;
  end if;
  if o.id is null or o.payment_livemode is distinct from p_mode then return; end if;
  if p.state='processing' and p.lease_until<=now_at and o.created_at>now_at-interval '12 hours' then
    update public.live_auction_payments ap set lease_until=now_at+interval '30 seconds' where ap.order_id=o.id;
    return query select o.id,b.id,o.amount_cents,o.fee_cents,o.stripe_account_id,
      a.customer_id,a.payment_method_id,a.shipping,o.stripe_payment_intent_id,p.state,true;
  else
    return query select o.id,b.id,o.amount_cents,o.fee_cents,o.stripe_account_id,
      a.customer_id,a.payment_method_id,a.shipping,o.stripe_payment_intent_id,p.state,false;
  end if;
end $$;

commit;
