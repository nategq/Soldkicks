-- REVIEW-ONLY release candidate. Do NOT apply to production without explicit
-- owner authorization, a verified backup/restore drill, and the hosted
-- test-mode rehearsal in ops/live-auction-autopay-rehearsal.md.
--
-- Phase 11: convert ordinary live autopay from per-bid full-amount
-- authorization holds to setup-only free bidding. Bidding requires a saved
-- card + shipping consent (setup only, no hold, no PaymentIntent); only the
-- winner is charged, once, at settlement (create -> bind -> confirm,
-- automatic capture, 7% / 700bps application fee pinned on the order).
--
-- Gates stay closed after applying this file: LIVE_AUCTION_AUTOPAY_ENABLED
-- defaults off in the app AND public.live_auction_controls defaults
-- false/false here. Flipping controls requires a deliberate privileged SQL
-- action; there is no app route. Applying this SQL alone enables nothing.
--
-- Charge type is PROVISIONAL pending the owner's destination-vs-direct
-- charge comparison (2026-12-26); it is not a final owner-approved model.
-- This SQL is charge-type agnostic (fee + seller account pinned on the
-- order either way), so flipping the app-side switch
-- (liveWinnerChargeType in src/lib/live-auction-payment-policy.ts) needs
-- no SQL change.
--
-- Sequence: drain legacy holds/payments with the old code first (the guard
-- below refuses otherwise), apply this file, deploy the Phase 11 app code,
-- rehearse in Preview/sandbox with Stripe test mode, and only then consider
-- enabling flag + controls. Enabling in production also disables the
-- storefront test-mode rollout by design (productionStorefrontEnabled);
-- that sequencing is a separate owner decision.
--
-- Rollback: keep controls false and re-apply the prior definitions of
-- place_bid (20261204175000), reserve_checkout (20261204210000),
-- list_due_automatic_live_winners / claim_live_winner_payment
-- (20261204195000), set_live_winner_payment / restart_automatic_live_bid /
-- start_automatic_flash_bid / prepare_live_bid_hold /
-- place_authorized_live_bid (20261204120000, prepare also 20261204210000).
-- New tables/columns are additive; never drop live_bid_requests or
-- live_auction_controls as an operational rollback once used. v3 consents
-- remain valid setup records.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- Drain guard: refuse to install while legacy money state is unresolved.
-- Legacy holds/payments finish through the existing release/settlement
-- lanes first; this candidate never cancels a hold itself.
do $drain$
begin
  if exists(select 1 from public.live_bid_holds
      where released_at is null and stripe_intent_id is not null) then
    raise exception 'Setup-only autopay: unreleased legacy bid holds must drain first';
  end if;
  if exists(select 1 from public.live_auction_payments where state='processing') then
    raise exception 'Setup-only autopay: processing winner payments must drain first';
  end if;
  if exists(select 1 from public.sneaker_listings
      where live_auto_payment and status='active' and ends_at>clock_timestamp()) then
    raise exception 'Setup-only autopay: an automatic live round is still open';
  end if;
end;
$drain$;

-- Default-closed DB controls (second gate behind the env flag). New rounds,
-- new bids, and new settlement claims check these; sync, restart, and
-- legacy release deliberately do not, so in-flight money always drains.
create table if not exists public.live_auction_controls(
  id boolean primary key default true check(id),
  bidding_enabled boolean not null default false,
  settlement_enabled boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by text
);
insert into public.live_auction_controls(id) values(true) on conflict(id) do nothing;
alter table public.live_auction_controls enable row level security;
revoke all on public.live_auction_controls from public,anon,authenticated;
grant select on public.live_auction_controls to service_role;

-- One row per client bid intent. The request UUID is generated per tap and
-- reused on retry of that tap, so a lost response replays to the original
-- bid instead of placing a second, higher bid against oneself.
create table if not exists public.live_bid_requests(
  request_id uuid primary key,
  buyer_id uuid not null references public.marketplace_profiles(id),
  listing_id uuid not null references public.sneaker_listings(id),
  round_started_at timestamptz not null,
  amount_cents integer not null check(amount_cents between 500 and 1000000),
  bid_id bigint unique references public.bids(id),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists live_bid_requests_listing_buyer
  on public.live_bid_requests(listing_id,buyer_id);
alter table public.live_bid_requests enable row level security;
revoke all on public.live_bid_requests from public,anon,authenticated;
grant select,insert,update on public.live_bid_requests to service_role;

-- Distinct 'canceled' feedback state in the winner-payment ledger.
do $state$
declare c record;
begin
  for c in
    select con.conname from pg_constraint con
    join pg_class rel on rel.oid=con.conrelid
    join pg_namespace ns on ns.oid=rel.relnamespace
    where con.contype='c' and ns.nspname='public'
      and rel.relname='live_auction_payments'
      and pg_get_constraintdef(con.oid) like '%state%'
  loop
    execute format('alter table public.live_auction_payments drop constraint %I',c.conname);
  end loop;
end;
$state$;
alter table public.live_auction_payments
  add constraint live_auction_payments_state_check
  check(state in ('processing','paid','declined','needs_action','canceled','restarted'));

-- A round cannot start as an automatic round while the DB gate is closed.
create or replace function public.start_automatic_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer,p_promo text)
returns void language plpgsql set search_path='' as $$
begin
  if not coalesce((select bidding_enabled from public.live_auction_controls where id),false) then
    raise exception 'Live bidding is temporarily paused. Try again shortly.';
  end if;
  perform public.start_flash_bid_with_promo(p_room,p_seller,p_listing,p_seconds,p_price_cents,p_promo);
  update public.sneaker_listings set live_auto_payment=true,live_round_started_at=clock_timestamp() where id=p_listing;
end $$;

-- Identical to the 20261204175000 body except the live_auto_payment guard
-- checks the eligible-bid request row (set via GUC by
-- place_eligible_live_bid) instead of a funded hold. All other guards
-- (storefront, room, seller/high-bidder, saved card, pending order, cap,
-- anti-snipe) are preserved.
CREATE OR REPLACE FUNCTION public.place_bid(p_user uuid, p_listing uuid, p_room uuid)
 RETURNS public.bids
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item public.sneaker_listings; placed public.bids; moment timestamptz; amount integer; room public.live_streams;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.storefront_starts_at is not null then raise exception 'Use the storefront bid action for this listing'; end if;
  moment := clock_timestamp();
  if item.id is null or item.status <> 'active' or item.listing_type='buy_now'
     or (item.ends_at is null and item.listing_type<>'live_auction') or item.ends_at <= moment then raise exception 'Auction is closed'; end if;
  if item.live_auto_payment and not exists (
    select 1 from public.live_bid_requests r
    where r.request_id::text=current_setting('soldkicks.eligible_request',true)
      and r.listing_id=p_listing and r.buyer_id=p_user and r.bid_id is null
      and r.round_started_at=item.live_round_started_at
      and r.amount_cents=coalesce(item.high_bid_cents+500,item.price_cents)
  ) then raise exception 'Save a card and shipping details before bidding live'; end if;
  if item.listing_type='live_auction' then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.seller_id=p_user or item.high_bidder_id=p_user then raise exception 'You cannot place this bid'; end if;
  if item.listing_type='live_auction' and not exists (
    select 1 from public.marketplace_profiles where id=p_user and has_payment_method
  ) then raise exception 'Save a card in your profile before bidding live'; end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status='pending') then raise exception 'Checkout is in progress'; end if;
  amount := coalesce(item.high_bid_cents+500,item.price_cents);
  if amount > 1000000 then raise exception 'Maximum bid reached'; end if;
  insert into public.bids(listing_id,bidder_id,amount_cents) values(p_listing,p_user,amount) returning * into placed;
  update public.sneaker_listings set high_bid_cents=amount, high_bidder_id=p_user,
    ends_at=case when item.listing_type='timed_auction' and ends_at-moment < interval '10 seconds' then moment+interval '15 seconds' else ends_at end
    where id=p_listing;
  return placed;
end $function$;

-- Setup-only bid placement: eligibility proof (consent row + saved-card
-- customer/PM, verified against Stripe by the app immediately before this
-- call) + exact round/amount + verified seller destination, in one
-- transaction. No hold row, no PaymentIntent. Replay of the same request
-- UUID with identical parameters returns the original bid even if since
-- outbid or the round has closed; reuse with different parameters is a
-- conflict. Simultaneous bids serialize on the listing lock + exact-amount
-- check; the loser re-taps at the new amount and can bid again at once.
create or replace function public.place_eligible_live_bid(
  p_user uuid,p_room uuid,p_listing uuid,p_mode boolean,p_round timestamptz,
  p_amount integer,p_consent uuid,p_customer text,p_method text,p_request uuid)
returns public.bids language plpgsql set search_path='' as $$
declare item public.sneaker_listings; room public.live_streams;
        c public.live_bid_consents; r public.live_bid_requests; b public.bids;
        destination text;
begin
  if p_request is null then
    raise exception 'Refresh the live auction to see the current bid amount';
  end if;
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  select * into r from public.live_bid_requests where request_id=p_request for update;
  if r.request_id is not null then
    if r.buyer_id is distinct from p_user or r.listing_id is distinct from p_listing
       or r.round_started_at is distinct from p_round
       or r.amount_cents is distinct from p_amount or r.bid_id is null then
      raise exception 'This bid request was already used. Refresh the live auction and try again.';
    end if;
    select * into b from public.bids where id=r.bid_id;
    return b;
  end if;
  if not coalesce((select bidding_enabled from public.live_auction_controls where id),false) then
    raise exception 'Live bidding is temporarily paused. Try again shortly.';
  end if;
  if item.id is null or not item.live_auto_payment or item.listing_type<>'live_auction'
    or item.status<>'active' or item.live_moderated_at is not null
    or item.live_round_started_at is distinct from p_round or p_round is null
    or item.ends_at is null or item.ends_at<=clock_timestamp()
    or room.id is null or room.status is distinct from 'live'
    or room.pinned_listing_id is distinct from item.id
    or item.stream_id is distinct from room.id
    or item.seller_id=p_user or item.high_bidder_id=p_user then
    raise exception 'This bid is no longer available';
  end if;
  if p_amount is distinct from coalesce(item.high_bid_cents+500,item.price_cents)
     or p_amount>1000000 then
    raise exception 'The bid price changed. Check the new price and tap again.';
  end if;
  -- Fail early, not at settlement, if the seller cannot be paid.
  select mp.stripe_account_id into destination from public.marketplace_profiles mp
    where mp.id=item.seller_id and mp.seller_verified;
  if destination is null then raise exception 'This seller cannot accept payments yet'; end if;
  select * into c from public.live_bid_consents where buyer_id=p_user and livemode=p_mode
    and consent_id=p_consent and customer_id=p_customer for share;
  if not found or p_method is null or p_method !~ '^pm_[A-Za-z0-9]+$' then
    raise exception 'Set up your card and shipping before bidding';
  end if;
  update public.marketplace_profiles set has_payment_method=true
    where id=p_user and stripe_customer_id=p_customer;
  if not found then raise exception 'Saved card setup changed'; end if;
  insert into public.live_bid_requests(request_id,buyer_id,listing_id,round_started_at,amount_cents)
    values(p_request,p_user,p_listing,p_round,p_amount);
  perform set_config('soldkicks.eligible_request',p_request::text,true);
  b:=public.place_bid(p_user,p_listing,p_room);
  perform set_config('soldkicks.eligible_request','',true);
  update public.bids set created_at=clock_timestamp() where id=b.id returning * into b;
  update public.live_bid_requests set bid_id=b.id where request_id=p_request;
  insert into public.live_bid_payment_snapshots(bid_id,buyer_id,livemode,consent_id,customer_id,payment_method_id,shipping)
    values(b.id,p_user,p_mode,p_consent,p_customer,p_method,c.shipping);
  return b;
end $$;

-- Due winners no longer need a hold; the bid snapshot is the eligibility
-- evidence. Moderation fence, 12-hour window, and lease condition kept.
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
  left join public.live_auction_payments p on p.bid_id=winner.id
  where s.live_auto_payment and s.listing_type='live_auction' and s.status='active' and s.live_moderated_at is null
    and s.ends_at<=clock_timestamp() and s.ends_at>clock_timestamp()-interval '12 hours'
    and (p.order_id is null or p.state='processing' and p.lease_until<=clock_timestamp())
  order by s.ends_at asc limit 20;
$$;

-- Single winner and single order across the timer, the room close button,
-- and retries. No hold is required; the snapshot is. The settlement
-- control gates creating a new order/payment only: an existing processing
-- payment stays claimable so in-flight settlement always drains. The
-- intent is NOT stamped here; the app creates it unconfirmed, binds it via
-- bind_live_winner_intent, then confirms. Fee (700bps) and seller account
-- are pinned on the order at claim time.
create or replace function public.claim_live_winner_settlement(p_listing uuid,p_mode boolean)
returns table(order_id uuid,bid_id bigint,amount_cents integer,fee_cents integer,stripe_account_id text,
  buyer_customer text,buyer_payment_method text,shipping jsonb,intent_id text,state text,claimed boolean)
language plpgsql set search_path='' as $$
declare item public.sneaker_listings; b public.bids; a public.live_bid_payment_snapshots;
        o public.orders; p public.live_auction_payments; destination text;
        now_at timestamptz:=clock_timestamp();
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
  select ap.* into p from public.live_auction_payments as ap where ap.bid_id=b.id for update;
  if p.order_id is null then
    if not coalesce((select settlement_enabled from public.live_auction_controls where id),false) then
      return;
    end if;
    select mp.stripe_account_id into destination from public.marketplace_profiles mp
      where mp.id=item.seller_id and mp.seller_verified;
    if destination is null then return; end if;
    -- Never create a charge alongside a preexisting manual checkout.
    if item.status<>'active' or exists(select 1 from public.orders oo where oo.listing_id=item.id and oo.status<>'expired') then return; end if;
    o:=public.reserve_market_checkout(item.high_bidder_id,item.id,null,p_mode,false);
    if o.is_official or o.buyer_id<>item.high_bidder_id or o.amount_cents<>b.amount_cents
       or o.status<>'pending' or o.stripe_session_id is not null
       or o.stripe_payment_intent_id is not null
       or o.fee_cents<>public.marketplace_independent_platform_fee(b.amount_cents)
       or o.stripe_account_id<>destination then raise exception 'Automatic auction order does not match the winner'; end if;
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

-- Bind-once: the first intent created for the order is the only intent
-- that can ever be bound to it. Re-binding the same intent is a no-op
-- (crash/retry safe); a different intent raises.
create or replace function public.bind_live_winner_intent(p_order uuid,p_intent text)
returns boolean language plpgsql set search_path='' as $$
declare o public.orders; ap public.live_auction_payments; listed uuid;
begin
  if p_intent is null or p_intent !~ '^pi_[A-Za-z0-9]+$' then
    raise exception 'Invalid automatic payment';
  end if;
  select listing_id into listed from public.orders where id=p_order;
  perform 1 from public.sneaker_listings where id=listed for update;
  select * into ap from public.live_auction_payments where order_id=p_order for update;
  select * into o from public.orders where id=p_order for update;
  if o.id is null or ap.order_id is null or o.is_official then
    raise exception 'Automatic order does not match its Stripe payment';
  end if;
  if o.stripe_payment_intent_id is not distinct from p_intent then return true; end if;
  if o.stripe_payment_intent_id is not null then
    raise exception 'Automatic order already has a different payment';
  end if;
  if ap.state<>'processing' or o.status<>'pending' then
    raise exception 'Automatic order is no longer payable';
  end if;
  update public.orders set stripe_payment_intent_id=p_intent where id=p_order;
  return true;
end $$;

-- Five-state feedback incl. distinct 'canceled'. Terminal states are
-- sticky (paid/restarted/canceled never flip); pending never overwrites a
-- definitive failure and is never reported as success.
create or replace function public.set_live_winner_payment(p_order uuid,p_intent text,p_amount integer,p_mode boolean,p_state text,p_buyer_email text default null)
returns boolean language plpgsql set search_path='' as $$
declare o public.orders; ap public.live_auction_payments; item public.sneaker_listings; a public.live_bid_payment_snapshots; listed uuid;
begin
  if p_intent !~ '^pi_[A-Za-z0-9]+$' or p_state not in ('processing','paid','declined','needs_action','canceled') then raise exception 'Invalid automatic payment'; end if;
  select listing_id into listed from public.orders where id=p_order;
  select * into item from public.sneaker_listings where id=listed for update;
  select * into ap from public.live_auction_payments where order_id=p_order for update;
  select * into o from public.orders where id=p_order for update;
  if o.id is null or ap.order_id is null or o.is_official or o.amount_cents<>p_amount or o.payment_livemode is distinct from p_mode
    or o.stripe_session_id is not null or o.stripe_payment_intent_id is distinct from p_intent
    then raise exception 'Automatic order does not match its Stripe payment'; end if;
  if ap.state='restarted' or ap.state='paid' then return false; end if;
  if ap.state='canceled' and p_state<>'canceled' then return false; end if;
  if not item.live_auto_payment or item.high_bidder_id is distinct from o.buyer_id or item.high_bid_cents<>o.amount_cents
    then raise exception 'Automatic order does not match the winner'; end if;
  if p_state='processing' and ap.state<>'processing' then return false; end if;
  update public.live_auction_payments set state=p_state,updated_at=clock_timestamp() where order_id=p_order;
  if p_state<>'paid' then return false; end if;
  select * into a from public.live_bid_payment_snapshots where bid_id=ap.bid_id;
  if o.status<>'pending' or item.status<>'active' or a.bid_id is null then raise exception 'Automatic purchase is no longer payable'; end if;
  update public.orders set status='awaiting_shipment',shipping=a.shipping,buyer_email=p_buyer_email,
    checkout_buyer_name=a.shipping->>'name',sneaker_title=concat_ws(' ',item.brand,item.model_name),
    sneaker_size=item.us_size,sneaker_size_system=item.size_system,sneaker_photo=item.photo_urls[1]
    where id=p_order;
  update public.sneaker_listings set status='sold' where id=item.id;
  return true;
end $$;

-- One-click restart/relist on definitive failure, now including 'canceled'.
-- Same listing, photos, and price are preserved; the round fence prevents
-- the old winning bid from ever being re-claimed.
create or replace function public.restart_automatic_live_bid(p_order uuid,p_seller uuid,p_intent text,p_mode boolean)
returns boolean language plpgsql set search_path='' as $$
declare o public.orders; item public.sneaker_listings; room public.live_streams; lp public.live_auction_payments; original_room uuid;
begin
  select s.stream_id into original_room from public.orders oo join public.sneaker_listings s on s.id=oo.listing_id
    where oo.id=p_order and oo.seller_id=p_seller;
  if original_room is not null then select * into room from public.live_streams where id=original_room and seller_id=p_seller for update; end if;
  select s.* into item from public.orders oo join public.sneaker_listings s on s.id=oo.listing_id
    where oo.id=p_order and oo.seller_id=p_seller for update of s;
  select * into lp from public.live_auction_payments where order_id=p_order for update;
  select * into o from public.orders where id=p_order and seller_id=p_seller for update;
  if o.id is null or lp.order_id is null or lp.state not in ('declined','needs_action','canceled') or o.status<>'pending'
     or o.payment_livemode is distinct from p_mode or o.stripe_payment_intent_id is distinct from p_intent
     or not item.live_auto_payment or item.high_bidder_id is distinct from o.buyer_id or item.status<>'active'
     or item.stream_id is distinct from original_room or item.ends_at is null or item.ends_at>clock_timestamp()
    then raise exception 'This automatic auction can no longer be restarted'; end if;
  update public.orders set status='expired',live_payment_relisted_at=clock_timestamp() where id=p_order;
  update public.live_auction_payments set state='restarted',updated_at=clock_timestamp() where order_id=p_order;
  update public.live_streams set pinned_listing_id=null where id=room.id and pinned_listing_id=item.id;
  update public.sneaker_listings set status='queued',stream_id=null,ends_at=null,high_bidder_id=null,high_bid_cents=null,
    live_round_started_at=clock_timestamp() where id=item.id;
  if room.status='live' and (room.pinned_listing_id is null or room.pinned_listing_id=item.id) then
    perform public.start_flash_bid(room.id,p_seller,item.id,30,item.price_cents);
    return true;
  end if;
  return false;
end $$;

-- Identical to the 20261204210000 body except the fee is always
-- marketplace_independent_platform_fee (700bps): there is no winning hold
-- left to pin a fee from.
create or replace function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; purchase public.orders; seller public.marketplace_profiles; amount integer; room public.live_streams; moment timestamptz;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or item.is_official or item.status <> 'active' or item.seller_id=p_user then raise exception 'Listing is unavailable'; end if;
  select * into purchase from public.orders where listing_id=p_listing and status='pending';
  if purchase.id is not null then
    if purchase.buyer_id <> p_user then raise exception 'Another checkout is in progress'; end if;
    return purchase;
  end if;
  if not public.marketplace_listing_allows_new_trade(p_listing,p_user) then raise exception 'This listing is unavailable'; end if;
  moment := clock_timestamp();
  -- A winning bid was placed while the room was live and can be settled after it ends.
  if item.listing_type='live_auction' and (item.ends_at is null or item.ends_at > moment) then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.listing_type='buy_now' then amount:=item.price_cents;
  elsif item.ends_at <= moment then
    if item.high_bidder_id is distinct from p_user then raise exception 'Checkout is reserved for the auction winner'; end if;
    amount:=item.high_bid_cents;
  elsif item.listing_type='timed_auction' and item.high_bidder_id is null then amount:=item.buy_now_cents;
  end if;
  if amount is null then raise exception 'Buy Now is unavailable'; end if;
  select * into seller from public.marketplace_profiles where id=item.seller_id;
  if not seller.seller_verified then raise exception 'Seller cannot accept payments'; end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
  values(p_listing,p_user,item.seller_id,amount,public.marketplace_independent_platform_fee(amount),seller.stripe_account_id,clock_timestamp()+interval '45 minutes')
  returning * into purchase;
  return purchase;
end $$;

-- Retire hold creation fail-closed: stale deploys get a clean refresh
-- message and no new hold can ever be created. list_releasable_live_bid_holds,
-- claim_releasable_live_bid_hold, and the live_bid_holds table stay
-- untouched for legacy drain and audit.
create or replace function public.prepare_live_bid_hold(p_id uuid,p_user uuid,p_room uuid,p_listing uuid,p_mode boolean,p_round timestamptz,p_amount integer)
returns public.live_bid_holds language plpgsql set search_path='' as $$
begin
  raise exception 'Bidding has changed. Refresh the live room and try again.';
end $$;

create or replace function public.place_authorized_live_bid(p_hold uuid,p_user uuid,p_room uuid,p_listing uuid,p_mode boolean,
  p_consent uuid,p_customer text,p_method text,p_intent text,p_capturable integer)
returns public.bids language plpgsql set search_path='' as $$
begin
  raise exception 'Bidding has changed. Refresh the live room and try again.';
end $$;

revoke execute on function
  public.start_automatic_flash_bid(uuid,uuid,uuid,integer,integer,text),
  public.place_bid(uuid,uuid,uuid),
  public.place_eligible_live_bid(uuid,uuid,uuid,boolean,timestamptz,integer,uuid,text,text,uuid),
  public.list_due_automatic_live_winners(boolean),
  public.claim_live_winner_settlement(uuid,boolean),
  public.bind_live_winner_intent(uuid,text),
  public.set_live_winner_payment(uuid,text,integer,boolean,text,text),
  public.restart_automatic_live_bid(uuid,uuid,text,boolean),
  public.reserve_checkout(uuid,uuid,uuid),
  public.prepare_live_bid_hold(uuid,uuid,uuid,uuid,boolean,timestamptz,integer),
  public.place_authorized_live_bid(uuid,uuid,uuid,uuid,boolean,uuid,text,text,text,integer)
  from public,anon,authenticated;
grant execute on function
  public.start_automatic_flash_bid(uuid,uuid,uuid,integer,integer,text),
  public.place_bid(uuid,uuid,uuid),
  public.place_eligible_live_bid(uuid,uuid,uuid,boolean,timestamptz,integer,uuid,text,text,uuid),
  public.list_due_automatic_live_winners(boolean),
  public.claim_live_winner_settlement(uuid,boolean),
  public.bind_live_winner_intent(uuid,text),
  public.set_live_winner_payment(uuid,text,integer,boolean,text,text),
  public.restart_automatic_live_bid(uuid,uuid,text,boolean),
  public.reserve_checkout(uuid,uuid,uuid),
  public.prepare_live_bid_hold(uuid,uuid,uuid,uuid,boolean,timestamptz,integer),
  public.place_authorized_live_bid(uuid,uuid,uuid,uuid,boolean,uuid,text,text,text,integer)
  to service_role;

commit;
