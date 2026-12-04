begin;
set local lock_timeout='5s';

alter table public.sneaker_listings add column live_auto_payment boolean not null default false;
alter table public.orders add column stripe_payment_intent_id text unique;
create table public.live_bid_consents (
  buyer_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  livemode boolean not null,
  consent_id uuid not null unique,
  customer_id text not null,
  setup_session_id text not null unique,
  shipping jsonb not null,
  accepted_at timestamptz not null default clock_timestamp(),
  primary key (buyer_id,livemode)
);
create table public.live_bid_payment_snapshots (
  bid_id bigint primary key references public.bids(id) on delete cascade,
  buyer_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  livemode boolean not null,
  consent_id uuid not null,
  customer_id text not null,
  payment_method_id text not null,
  shipping jsonb not null
);
create table public.live_auction_payments (
  order_id uuid primary key references public.orders(id) on delete cascade,
  bid_id bigint not null unique references public.live_bid_payment_snapshots(bid_id),
  state text not null default 'processing' check (state in ('processing','paid','declined','needs_action','restarted')),
  lease_until timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
-- An intent must be durably registered before it is confirmed. Abandoned or
-- outbid authorizations can then be canceled even if every browser disconnects.
create table public.live_bid_holds (
  id uuid primary key,
  listing_id uuid not null references public.sneaker_listings(id),
  buyer_id uuid not null references public.marketplace_profiles(id),
  livemode boolean not null,
  round_started_at timestamptz not null,
  amount_cents integer not null check (amount_cents between 500 and 1000000),
  fee_cents integer not null,
  destination text not null,
  stripe_intent_id text unique check (stripe_intent_id ~ '^pi_[A-Za-z0-9]+$'),
  bid_id bigint unique references public.bids(id),
  expires_at timestamptz not null default (clock_timestamp()+interval '25 seconds'),
  released_at timestamptz
);
alter table public.live_bid_holds enable row level security;
revoke all on public.live_bid_holds from public,anon,authenticated;
grant select,insert,update,delete on public.live_bid_holds to service_role;
create unique index live_bid_single_inflight on public.live_bid_holds(listing_id,buyer_id,round_started_at)
  where bid_id is null and released_at is null;
create index live_bid_unreleased on public.live_bid_holds(expires_at) where released_at is null and stripe_intent_id is not null;

alter table public.live_bid_consents enable row level security;
alter table public.live_bid_payment_snapshots enable row level security;
alter table public.live_auction_payments enable row level security;
revoke all on public.live_bid_consents,public.live_bid_payment_snapshots,public.live_auction_payments from public,anon,authenticated;
grant select,insert,update,delete on public.live_bid_consents,public.live_bid_payment_snapshots,public.live_auction_payments to service_role;
create index live_autopay_due on public.sneaker_listings(ends_at)
  where status='active' and live_auto_payment and high_bidder_id is not null;

create function public.start_automatic_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer,p_promo text)
returns void language plpgsql set search_path='' as $$
begin
  perform public.start_flash_bid_with_promo(p_room,p_seller,p_listing,p_seconds,p_price_cents,p_promo);
  update public.sneaker_listings set live_auto_payment=true,live_round_started_at=clock_timestamp() where id=p_listing;
end $$;

CREATE OR REPLACE FUNCTION public.place_bid(p_user uuid, p_listing uuid, p_room uuid)
 RETURNS bids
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
  moment := clock_timestamp();
  if item.id is null or item.status <> 'active' or item.listing_type='buy_now'
     or (item.ends_at is null and item.listing_type<>'live_auction') or item.ends_at <= moment then raise exception 'Auction is closed'; end if;
  if item.live_auto_payment and not exists (
    select 1 from public.live_bid_holds h
    where h.id::text=current_setting('soldkicks.authorized_hold',true) and h.listing_id=p_listing and h.buyer_id=p_user
      and h.bid_id is null and h.released_at is null and h.stripe_intent_id is not null
      and h.expires_at>moment and h.round_started_at=item.live_round_started_at
      and h.amount_cents=coalesce(item.high_bid_cents+500,item.price_cents)
  ) then raise exception 'A card authorization is required before bidding'; end if;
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


create function public.prepare_live_bid_hold(p_id uuid,p_user uuid,p_room uuid,p_listing uuid,p_mode boolean,p_round timestamptz,p_amount integer)
returns public.live_bid_holds language plpgsql set search_path='' as $$
declare item public.sneaker_listings; room public.live_streams; destination text; h public.live_bid_holds;
begin
  select * into room from public.live_streams where id=p_room for share;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or not item.live_auto_payment or item.listing_type<>'live_auction' or item.status<>'active'
    or item.live_round_started_at is distinct from p_round or p_round is null or item.ends_at<=clock_timestamp()
    or room.status is distinct from 'live' or room.pinned_listing_id is distinct from item.id
    or item.stream_id is distinct from room.id or item.seller_id=p_user or item.high_bidder_id=p_user then
    raise exception 'This bid is no longer available';
  end if;
  if p_amount is distinct from coalesce(item.high_bid_cents+500,item.price_cents) or p_amount>1000000 then
    raise exception 'The bid price changed. Check the new price and tap again.';
  end if;
  select stripe_account_id into destination from public.marketplace_profiles where id=item.seller_id and seller_verified;
  if destination is null then raise exception 'This seller cannot accept payments yet'; end if;
  -- A timed-out attempt with no saved intent cannot have authorized funds.
  update public.live_bid_holds set released_at=clock_timestamp() where listing_id=p_listing and buyer_id=p_user
    and bid_id is null and stripe_intent_id is null and released_at is null and expires_at<=clock_timestamp();
  if exists(select 1 from public.live_bid_holds where listing_id=p_listing and buyer_id=p_user
    and released_at is null) then
    -- Never stack two holds on the same card for the same listing. The worker
    -- releases an outbid authorization before this buyer can bid again.
    raise exception 'Your previous card check is still clearing. Try again shortly.';
  end if;
  insert into public.live_bid_holds(id,listing_id,buyer_id,livemode,round_started_at,amount_cents,fee_cents,destination)
    values(p_id,p_listing,p_user,p_mode,p_round,p_amount,round(p_amount*0.07),destination) returning * into h;
  return h;
end $$;

create function public.place_authorized_live_bid(p_hold uuid,p_user uuid,p_room uuid,p_listing uuid,p_mode boolean,
  p_consent uuid,p_customer text,p_method text,p_intent text,p_capturable integer)
returns public.bids language plpgsql set search_path='' as $$
declare c public.live_bid_consents; b public.bids; h public.live_bid_holds; item public.sneaker_listings;
begin
  perform 1 from public.live_streams where id=p_room for share;
  select * into item from public.sneaker_listings where id=p_listing for update;
  select * into h from public.live_bid_holds where id=p_hold for update;
  if h.id is null or h.listing_id<>p_listing or h.buyer_id<>p_user or h.livemode is distinct from p_mode
    or h.bid_id is not null or h.released_at is not null or h.expires_at<=clock_timestamp()
    or h.stripe_intent_id is null or h.stripe_intent_id is distinct from p_intent
    or h.amount_cents is distinct from p_capturable or h.round_started_at is distinct from item.live_round_started_at
    or not item.live_auto_payment or item.listing_type<>'live_auction' then
    raise exception 'The card authorization is no longer valid for this bid';
  end if;
  if h.amount_cents<>coalesce(item.high_bid_cents+500,item.price_cents) then
    raise exception 'The bid price changed. Check the new price and tap again.';
  end if;
  select * into c from public.live_bid_consents where buyer_id=p_user and livemode=p_mode
    and consent_id=p_consent and customer_id=p_customer for share;
  if not found or p_method is null or p_method !~ '^pm_[A-Za-z0-9]+$' then raise exception 'Set up your card and shipping before bidding'; end if;
  update public.marketplace_profiles set has_payment_method=true where id=p_user and stripe_customer_id=p_customer;
  if not found then raise exception 'Saved card setup changed'; end if;
  perform set_config('soldkicks.authorized_hold',h.id::text,true);
  b:=public.place_bid(p_user,p_listing,p_room);
  perform set_config('soldkicks.authorized_hold','',true);
  if item.ends_at is not null and item.ends_at<=clock_timestamp() then raise exception 'Auction is closed'; end if;
  update public.bids set created_at=clock_timestamp() where id=b.id returning * into b;
  insert into public.live_bid_payment_snapshots(bid_id,buyer_id,livemode,consent_id,customer_id,payment_method_id,shipping)
    values(b.id,p_user,p_mode,p_consent,p_customer,p_method,c.shipping);
  update public.live_bid_holds set bid_id=b.id where id=h.id;
  return b;
end $$;

create function public.list_releasable_live_bid_holds(p_mode boolean,p_listing uuid default null)
returns table(id uuid,stripe_intent_id text) language sql volatile set search_path='' as $$
  select h.id,h.stripe_intent_id from public.live_bid_holds h
  join public.sneaker_listings s on s.id=h.listing_id
  left join public.bids b on b.id=h.bid_id
  where (p_listing is null or h.listing_id=p_listing) and h.livemode=p_mode and h.released_at is null and h.stripe_intent_id is not null and (
    (h.bid_id is null and h.expires_at<=clock_timestamp())
    or (h.bid_id is not null and (s.live_round_started_at is distinct from h.round_started_at
       or b.bidder_id is distinct from s.high_bidder_id or b.amount_cents is distinct from s.high_bid_cents)))
  order by h.expires_at limit 20;
$$;

create or replace function public.end_flash_bid(p_room uuid,p_seller uuid,p_listing uuid) returns integer
language plpgsql security invoker set search_path = '' as $$
declare room public.live_streams; item public.sneaker_listings;
begin
  select * into room from public.live_streams
    where id=p_room and seller_id=p_seller and status='live' for update;
  if room.id is null or room.pinned_listing_id is distinct from p_listing then
    raise exception 'This sneaker is no longer pinned in your live room';
  end if;
  select * into item from public.sneaker_listings
    where id=p_listing and seller_id=p_seller and stream_id=p_room and listing_type='live_auction' for update;
  if item.id is null or item.status not in ('active','sold') then
    raise exception 'There is no flash bid to end';
  end if;
  if item.live_auto_payment and item.status='active' and item.ends_at>clock_timestamp() then
    raise exception 'Wait for the live auction timer to finish';
  end if;
  if item.status='active' and item.high_bidder_id is null and not exists (
    select 1 from public.orders where listing_id=item.id and status='pending'
  ) then
    update public.live_streams set pinned_listing_id=null where id=p_room;
    update public.sneaker_listings set status='queued',stream_id=null,ends_at=null where id=item.id;
  elsif item.status='active' then
    update public.sneaker_listings set ends_at=least(ends_at,clock_timestamp()) where id=item.id;
  end if;
  return item.high_bid_cents;
end $$;

create function public.reserve_manual_market_checkout(p_user uuid,p_listing uuid,p_room uuid,p_livemode boolean,p_official_enabled boolean)
returns public.orders language plpgsql set search_path='' as $$
declare item public.sneaker_listings;
begin
  if p_room is not null then perform 1 from public.live_streams where id=p_room for share; end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.listing_type='live_auction' and item.live_auto_payment then
    raise exception 'This auction uses the saved card for the winning bid. Check your payment status.';
  end if;
  return public.reserve_market_checkout(p_user,p_listing,p_room,p_livemode,p_official_enabled);
end $$;

create function public.list_due_automatic_live_winners(p_mode boolean)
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
  where s.live_auto_payment and s.listing_type='live_auction' and s.status='active'
    and s.ends_at<=clock_timestamp() and s.ends_at>clock_timestamp()-interval '12 hours'
    and (p.order_id is null or p.state='processing' and p.lease_until<=clock_timestamp())
  order by s.ends_at asc limit 20;
$$;

-- Single winner and single order across the timer, the room close button, and retries.
create function public.claim_live_winner_payment(p_listing uuid,p_mode boolean)
returns table(order_id uuid,bid_id bigint,amount_cents integer,fee_cents integer,stripe_account_id text,
  buyer_customer text,buyer_payment_method text,shipping jsonb,intent_id text,state text,claimed boolean)
language plpgsql set search_path='' as $$
declare item public.sneaker_listings; b public.bids; a public.live_bid_payment_snapshots;
        o public.orders; p public.live_auction_payments; h public.live_bid_holds; now_at timestamptz:=clock_timestamp();
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or not item.live_auto_payment or item.is_official or item.listing_type<>'live_auction'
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

create function public.set_live_winner_payment(p_order uuid,p_intent text,p_amount integer,p_mode boolean,p_state text,p_buyer_email text default null)
returns boolean language plpgsql set search_path='' as $$
declare o public.orders; ap public.live_auction_payments; item public.sneaker_listings; a public.live_bid_payment_snapshots; listed uuid;
begin
  if p_intent !~ '^pi_[A-Za-z0-9]+$' or p_state not in ('processing','paid','declined','needs_action') then raise exception 'Invalid automatic payment'; end if;
  select listing_id into listed from public.orders where id=p_order;
  select * into item from public.sneaker_listings where id=listed for update;
  select * into ap from public.live_auction_payments where order_id=p_order for update;
  select * into o from public.orders where id=p_order for update;
  if o.id is null or ap.order_id is null or o.is_official or o.amount_cents<>p_amount or o.payment_livemode is distinct from p_mode
    or o.stripe_session_id is not null or o.stripe_payment_intent_id is distinct from p_intent
    then raise exception 'Automatic order does not match its Stripe payment'; end if;
  if ap.state='restarted' or ap.state='paid' then return false; end if;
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

create function public.restart_automatic_live_bid(p_order uuid,p_seller uuid,p_intent text,p_mode boolean)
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
  if o.id is null or lp.order_id is null or lp.state not in ('declined','needs_action') or o.status<>'pending'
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

revoke execute on function public.start_automatic_flash_bid(uuid,uuid,uuid,integer,integer,text),
  public.prepare_live_bid_hold(uuid,uuid,uuid,uuid,boolean,timestamptz,integer),
  public.place_authorized_live_bid(uuid,uuid,uuid,uuid,boolean,uuid,text,text,text,integer),public.list_releasable_live_bid_holds(boolean,uuid),public.claim_live_winner_payment(uuid,boolean),
  public.reserve_manual_market_checkout(uuid,uuid,uuid,boolean,boolean),public.list_due_automatic_live_winners(boolean),
  public.set_live_winner_payment(uuid,text,integer,boolean,text,text),public.restart_automatic_live_bid(uuid,uuid,text,boolean)
  from public,anon,authenticated;
grant execute on function public.start_automatic_flash_bid(uuid,uuid,uuid,integer,integer,text),
  public.prepare_live_bid_hold(uuid,uuid,uuid,uuid,boolean,timestamptz,integer),
  public.place_authorized_live_bid(uuid,uuid,uuid,uuid,boolean,uuid,text,text,text,integer),public.list_releasable_live_bid_holds(boolean,uuid),public.claim_live_winner_payment(uuid,boolean),
  public.reserve_manual_market_checkout(uuid,uuid,uuid,boolean,boolean),public.list_due_automatic_live_winners(boolean),
  public.set_live_winner_payment(uuid,text,integer,boolean,text,text),public.restart_automatic_live_bid(uuid,uuid,text,boolean)
  to service_role;
commit;
