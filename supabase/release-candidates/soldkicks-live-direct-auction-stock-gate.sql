-- DORMANT; apply only after due-round, writer, pipeline, durable-settlement
-- and order-handoff. Never releases inventory on uncertainty or provider retry.
begin;
create table soldkicks_auction_direct.winner_stock_reservations(
  listing_id uuid primary key references public.sneaker_listings(id),
  room_id uuid not null references public.live_streams(id),
  round_id uuid not null unique references soldkicks_auction_direct.claims(round_id),
  claim_key uuid not null unique
);
alter table soldkicks_auction_direct.winner_stock_reservations enable row level security;
revoke all on soldkicks_auction_direct.winner_stock_reservations from public,anon,authenticated,service_role;

alter function public.soldkicks_auction_reserve_provider_lane(uuid,uuid,text,text,text) set schema soldkicks_auction_direct;
revoke all on function soldkicks_auction_direct.soldkicks_auction_reserve_provider_lane(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;

create function public.soldkicks_auction_reserve_provider_lane(
  p_round uuid,p_claim uuid,p_lane text,p_key text,p_intent text
) returns boolean language plpgsql security definer set search_path='' as $gate$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  c soldkicks_auction_direct.claims%rowtype;
  s soldkicks_auction_direct.winner_stock_reservations%rowtype;
begin
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round and state='claimed';
  if not found then return false; end if;
  -- Require the exact active pin when first reserving. Later retries do not
  -- depend on the host keeping the old pin or broadcast open.
  select * into s from soldkicks_auction_direct.winner_stock_reservations where listing_id=r.listing_id;
  if not found then
    perform 1 from public.live_streams room
      where room.id=r.room_id and room.seller_id=r.seller_id and room.status='live'
        and room.pinned_listing_id=r.listing_id for share;
    if not found then return false; end if;
  end if;
  perform 1 from public.sneaker_listings item
    where item.id=r.listing_id and item.seller_id=r.seller_id and item.status='active'
      and item.moderated_at is null and item.live_moderated_at is null
      and item.listing_type='live_auction' and item.is_official is false and item.is_dropship is false
    for update;
  if not found then return false; end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or row(c.claim_key,c.seller_id,c.seller_account) is distinct from row(p_claim,r.seller_id,r.seller_account)
    or not exists(select 1 from soldkicks_auction_direct.order_shipping_snapshot a
      where a.round_id=c.round_id and row(a.claim_key,a.bid_id,a.buyer_id,a.consent_id)
        is not distinct from row(c.claim_key,c.bid_id,c.buyer_id,c.consent_id)
        and soldkicks_auction_direct.order_address_ok(a.shipping))
    or exists(select 1 from public.orders o where o.listing_id=r.listing_id
      and (o.stripe_session_id is not null or o.stripe_payment_intent_id is not null
        or o.status is null or o.status not in ('expired','failed','cancelled')))
    or exists(select 1 from public.live_bid_holds h where h.listing_id=r.listing_id and h.released_at is null)
    then return false; end if;
  select * into s from soldkicks_auction_direct.winner_stock_reservations where listing_id=r.listing_id;
  if found then
    if row(s.room_id,s.round_id,s.claim_key) is distinct from row(r.room_id,r.round_id,p_claim)
      then return false; end if;
  elsif p_lane is distinct from 'create' or c.stripe_intent is not null
    or exists(select 1 from soldkicks_auction_direct.provider_attempts where round_id=p_round)
    then return false;
  end if;
  if not soldkicks_auction_direct.soldkicks_auction_reserve_provider_lane(p_round,p_claim,p_lane,p_key,p_intent)
    then return false; end if;
  insert into soldkicks_auction_direct.winner_stock_reservations values(r.listing_id,r.room_id,p_round,p_claim)
    on conflict(listing_id) do nothing;
  return true;
end;
$gate$;
revoke all on function public.soldkicks_auction_reserve_provider_lane(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_reserve_provider_lane(uuid,uuid,text,text,text) to service_role;

-- Serialize stock with legacy order insertion/change. Only the paid handoff's
-- exact immutable snapshot is admissible while canonical stock is reserved.
create function soldkicks_auction_direct.winner_order_stock_fence()
returns trigger language plpgsql security definer set search_path='' as $fence$
declare s soldkicks_auction_direct.winner_stock_reservations%rowtype;
begin
  perform 1 from public.sneaker_listings where id=new.listing_id for update;
  select * into s from soldkicks_auction_direct.winner_stock_reservations where listing_id=new.listing_id;
  if not found or exists(select 1 from soldkicks_auction_direct.canonical_orders x
    where x.round_id=s.round_id and x.order_id=new.id and x.intent_id=new.stripe_payment_intent_id)
    then return new; end if;
  if tg_op='INSERT' and exists(
    select 1 from soldkicks_auction_direct.terminal_handoffs h
    join soldkicks_auction_direct.order_shipping_snapshot a on a.round_id=h.round_id
      and a.claim_key=h.claim_key and a.buyer_id=h.buyer_id
    where h.round_id=s.round_id and h.claim_key=s.claim_key and h.action='paid_order'
      and row(new.buyer_id,new.seller_id,new.stripe_account_id,new.amount_cents,new.fee_cents,
        new.stripe_payment_intent_id,new.shipping,new.checkout_buyer_name)
        is not distinct from row(h.buyer_id,h.seller_id,h.seller_account,h.amount_cents,h.fee_cents,
          h.intent_id,a.shipping,a.shipping->>'name')
      and new.status='awaiting_shipment' and new.payment_livemode is true
      and new.is_official is false and new.is_dropship is false
    ) then return new; end if;
  raise exception 'Listing reserved for the winning auction bid';
end;
$fence$;
revoke all on function soldkicks_auction_direct.winner_order_stock_fence()
  from public,anon,authenticated,service_role;
create trigger winner_order_stock_fence before insert or update of listing_id,status on public.orders
  for each row execute function soldkicks_auction_direct.winner_order_stock_fence();

-- A legacy funded bid starts in this ledger before touching the provider.
-- Serialize its creation with the canonical stock check, independent of app routes.
create function soldkicks_auction_direct.winner_legacy_hold_fence()
returns trigger language plpgsql security definer set search_path='' as $fence$
begin
  perform 1 from public.sneaker_listings where id=new.listing_id for update;
  if exists(select 1 from soldkicks_auction_direct.winner_stock_reservations s where s.listing_id=new.listing_id)
    then raise exception 'Listing reserved for the winning auction bid'; end if;
  return new;
end;
$fence$;
revoke all on function soldkicks_auction_direct.winner_legacy_hold_fence()
  from public,anon,authenticated,service_role;
create trigger winner_legacy_hold_fence before insert or update of listing_id on public.live_bid_holds
  for each row execute function soldkicks_auction_direct.winner_legacy_hold_fence();

create function soldkicks_auction_direct.winner_listing_stock_fence()
returns trigger language plpgsql security definer set search_path='' as $fence$
begin
  if not exists(select 1 from soldkicks_auction_direct.winner_stock_reservations s where s.listing_id=old.id)
    then return new; end if;
  if row(new.seller_id,new.listing_type,new.is_official,new.is_dropship)
      is distinct from row(old.seller_id,old.listing_type,old.is_official,old.is_dropship)
    or (new.status is distinct from old.status and not (new.status='sold' and exists(
      select 1 from soldkicks_auction_direct.winner_stock_reservations s
      join soldkicks_auction_direct.canonical_orders o on o.round_id=s.round_id where s.listing_id=old.id
    ))) then raise exception 'Listing reserved for the winning auction bid'; end if;
  return new;
end;
$fence$;
revoke all on function soldkicks_auction_direct.winner_listing_stock_fence()
  from public,anon,authenticated,service_role;
create trigger winner_listing_stock_fence before update of status,seller_id,listing_type,is_official,is_dropship
  on public.sneaker_listings for each row execute function soldkicks_auction_direct.winner_listing_stock_fence();
commit;
