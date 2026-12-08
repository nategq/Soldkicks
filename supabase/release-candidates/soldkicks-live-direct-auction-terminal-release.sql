-- Dormant after order-handoff, stock-gate, terminal-entry and pilot-host.
-- Independent of bids, hosted notices, live provider configuration or cron.
begin;
create table soldkicks_auction_direct.terminal_releases(
  round_id uuid primary key references soldkicks_auction_direct.terminal_handoffs(round_id),
  order_id uuid unique references public.orders(id),
  release_action text not null check(release_action in ('paid_room_slot','zero_capture_requeued')),
  check((release_action='paid_room_slot')=(order_id is not null)),
  committed_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_auction_direct.terminal_releases enable row level security;
revoke all on soldkicks_auction_direct.terminal_releases from public,anon,authenticated,service_role;

alter table soldkicks_auction_direct.due_rounds drop constraint due_rounds_state_check,
  add constraint due_rounds_state_check check(state in ('open','claimed','no_bid','canceled','paid_terminal','zero_capture_terminal'));
create or replace function soldkicks_auction_direct.fence_due_round()
returns trigger language plpgsql set search_path='' as $round$
begin
  if tg_op='DELETE' then raise exception 'Auction round must be retained'; end if;
  if row(new.round_id,new.room_id,new.listing_id,new.seller_id,new.seller_account,
         new.opening_cents,new.increment_cents,new.opened_at,new.closes_at)
    is distinct from row(old.round_id,old.room_id,old.listing_id,old.seller_id,old.seller_account,
         old.opening_cents,old.increment_cents,old.opened_at,old.closes_at) then
    raise exception 'Auction round cannot change';
  end if;
  if old.state='open' and new.state in ('claimed','no_bid','canceled') then return new; end if;
  if old.state='claimed' and exists(select 1 from soldkicks_auction_direct.terminal_releases
      where round_id=old.round_id and (
        (new.state='paid_terminal' and release_action='paid_room_slot') or
        (new.state='zero_capture_terminal' and release_action='zero_capture_requeued'))) then return new; end if;
  raise exception 'Auction round cannot change';
end;
$round$;

create function public.soldkicks_auction_release_paid_room(p_round uuid)
returns text language plpgsql security definer set search_path='' as $release$
declare r soldkicks_auction_direct.due_rounds; c soldkicks_auction_direct.claims;
  h soldkicks_auction_direct.terminal_handoffs; o public.orders;
begin
  select * into h from soldkicks_auction_direct.terminal_handoffs where round_id=p_round and action='paid_order';
  if not found then return 'review'; end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round;
  if not found then return 'review'; end if;
  perform 1 from public.live_streams room where room.id=r.room_id and room.seller_id=r.seller_id for update;
  if not found then return 'review'; end if;
  -- Lock listing before claim, like the original reserve lane. This consumer
  -- only sees a handoff after the paid order's transaction has committed.
  perform 1 from public.sneaker_listings item where item.id=r.listing_id and item.status='sold'
    and item.seller_id=r.seller_id and item.is_official is false and item.is_dropship is false
    and item.listing_type='live_auction' for update;
  if not found then return 'review'; end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or c.state<>'charging' or
    row(c.claim_key,c.stripe_intent,c.buyer_id,c.seller_id,c.seller_account,c.amount_cents,c.fee_cents)
    is distinct from row(h.claim_key,h.intent_id,h.buyer_id,h.seller_id,h.seller_account,h.amount_cents,h.fee_cents)
    then return 'review'; end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  if not found or row(r.seller_id,r.seller_account) is distinct from row(h.seller_id,h.seller_account)
    or not exists(select 1 from soldkicks_auction_direct.terminal_events where event_id=h.initial_event and round_id=p_round)
    or not exists(select 1 from soldkicks_auction_direct.winner_stock_reservations s
      where row(s.listing_id,s.room_id,s.round_id,s.claim_key)=(r.listing_id,r.room_id,p_round,h.claim_key))
    then return 'review'; end if;
  select orders.* into o from soldkicks_auction_direct.canonical_orders m
    join public.orders orders on orders.id=m.order_id
    where m.round_id=p_round and m.intent_id=h.intent_id;
  if not found or o.status not in ('paid','awaiting_shipment','shipped','delivered') or
     row(o.listing_id,o.buyer_id,o.seller_id,o.stripe_account_id,o.amount_cents,o.fee_cents,o.stripe_payment_intent_id)
     is distinct from row(r.listing_id,h.buyer_id,h.seller_id,h.seller_account,h.amount_cents,h.fee_cents,h.intent_id)
     or o.payment_livemode is not true or o.is_official is not false or o.is_dropship is not false
     or o.stripe_session_id is not null then return 'review'; end if;

  if r.state='paid_terminal' then
    return case when exists(select 1 from soldkicks_auction_direct.terminal_releases
      where round_id=p_round and order_id=o.id) then 'duplicate' else 'review' end;
  end if;
  if r.state<>'claimed' then return 'review'; end if;
  insert into soldkicks_auction_direct.terminal_releases(round_id,order_id,release_action)
    values(p_round,o.id,'paid_room_slot');
  update soldkicks_auction_direct.due_rounds set state='paid_terminal' where round_id=p_round;
  update public.live_streams set pinned_listing_id=null
    where id=r.room_id and seller_id=h.seller_id and pinned_listing_id=r.listing_id;
  -- Keep the sold listing reservation as a tombstone; this is not a relist.
  -- Do not change stream state or touch video.
  return 'applied';
exception when unique_violation then return 'review';
end;
$release$;
revoke all on function public.soldkicks_auction_release_paid_room(uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_release_paid_room(uuid) to service_role;

-- Check that explicit host recovery could be safe. The mutation repeats
-- all tests under the exact room/listing locks, never using UI input as proof.
create function public.soldkicks_auction_zero_capture_restart_ready(p_room uuid,p_round uuid,p_seller uuid)
returns boolean language sql stable security definer set search_path='' as $ready$
  select exists(
    select 1 from soldkicks_auction_direct.terminal_handoffs h
    join soldkicks_auction_direct.terminal_events e on e.round_id=h.round_id and e.event_id=h.initial_event
    join soldkicks_auction_direct.claims c on c.round_id=h.round_id and c.claim_key=h.claim_key and c.stripe_intent=h.intent_id
    join soldkicks_auction_direct.due_rounds r on r.round_id=c.round_id and r.seller_id=c.seller_id and r.seller_account=c.seller_account
    join soldkicks_auction_direct.winner_stock_reservations s on s.round_id=r.round_id and s.room_id=r.room_id
      and s.listing_id=r.listing_id and s.claim_key=c.claim_key
    join soldkicks_auction_direct.host_preparations prep on prep.round_id=r.round_id and prep.room_id=r.room_id and
      prep.listing_id=r.listing_id and prep.seller_id=r.seller_id and prep.seller_account=r.seller_account and prep.state='published'
    join public.live_streams room on room.id=r.room_id and room.seller_id=r.seller_id and room.pinned_listing_id=r.listing_id
    join public.sneaker_listings item on item.id=r.listing_id and item.seller_id=r.seller_id
    where r.round_id=p_round and r.room_id=p_room and r.seller_id=p_seller and r.state='claimed'
      and h.action='zero_capture_relist' and c.state='charging' and room.status='live'
      and item.status='active' and item.listing_type='live_auction' and item.is_official is false and item.is_dropship is false
      and item.moderated_at is null and item.live_moderated_at is null
      and item.stream_id=r.room_id and item.ends_at=r.closes_at and item.live_round_started_at=r.opened_at
      and item.live_auto_payment is false and item.high_bid_cents is null and item.high_bidder_id is null
      and not exists(select 1 from soldkicks_auction_direct.canonical_orders m where m.round_id=r.round_id)
      and not exists(select 1 from public.orders o where o.listing_id=r.listing_id
        and (o.status is null or o.status not in ('expired','failed','cancelled') or
          o.stripe_payment_intent_id is not null or o.stripe_session_id is not null))
      and not exists(select 1 from public.live_bid_holds k where k.listing_id=r.listing_id and k.released_at is null)
  )
$ready$;
revoke all on function public.soldkicks_auction_zero_capture_restart_ready(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_zero_capture_restart_ready(uuid,uuid,uuid) to service_role;
-- Explicit authenticated host recovery returns the exact lot to the queue so
-- the host can prepare it again with fresh round readiness. It never reopens
-- bidding or edits the old bid, order or consent history.
create function public.soldkicks_auction_requeue_zero_capture(p_room uuid,p_round uuid,p_seller uuid)
returns text language plpgsql security definer set search_path='' as $requeue$
declare r soldkicks_auction_direct.due_rounds;
begin
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round and room_id=p_room and seller_id=p_seller;
  if not found then return 'review'; end if;
  perform 1 from public.live_streams where id=p_room and seller_id=p_seller for update;
  if not found then return 'review'; end if;
  if exists(select 1 from soldkicks_auction_direct.terminal_releases
    where round_id=p_round and release_action='zero_capture_requeued')
    then return 'duplicate'; end if;
  perform 1 from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room
    and seller_id=p_seller and state='published' for update;
  if not found then return 'review'; end if;
  perform 1 from public.sneaker_listings where id=r.listing_id and seller_id=p_seller for update;
  if not found then return 'review'; end if;
  perform 1 from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or not public.soldkicks_auction_zero_capture_restart_ready(p_room,p_round,p_seller)
    then return 'review'; end if;
  insert into soldkicks_auction_direct.terminal_releases(round_id,release_action)
    values(p_round,'zero_capture_requeued');
  update soldkicks_auction_direct.due_rounds set state='zero_capture_terminal' where round_id=p_round;
  delete from soldkicks_auction_direct.winner_stock_reservations where round_id=p_round and listing_id=r.listing_id;
  if not found then raise exception 'Missing bound room inventory'; end if;
  update public.sneaker_listings set status='queued',stream_id=null,ends_at=null,live_round_started_at=null
    where id=r.listing_id and seller_id=p_seller and stream_id=p_room and status='active';
  if not found then raise exception 'Bound listing changed'; end if;
  update public.live_streams set pinned_listing_id=null where id=p_room and seller_id=p_seller and pinned_listing_id=r.listing_id;
  if not found then raise exception 'Bound pin changed'; end if;
  return 'requeued';
exception when unique_violation then return 'review';
end;
$requeue$;
revoke all on function public.soldkicks_auction_requeue_zero_capture(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_requeue_zero_capture(uuid,uuid,uuid) to service_role;
commit;
