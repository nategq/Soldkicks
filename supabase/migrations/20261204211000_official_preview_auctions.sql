begin;
set local lock_timeout='5s';

-- This migration is for the isolated Preview database. No live-payment mode,
-- public grants, Stripe transfers, legacy pin or legacy storefront writes.
create table public.official_preview_auctions (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.sneaker_listings(id),
  seller_id uuid not null references public.marketplace_profiles(id),
  room_id uuid references public.live_streams(id),
  mode text not null check(mode in ('timed','live')),
  opening_cents integer not null check(opening_cents between 500 and 1000000),
  created_at timestamptz not null default clock_timestamp(),
  ends_at timestamptz not null,
  status text not null default 'open' check(status in ('open','closing','capture_pending','no_winner','captured','expired')),
  winner_bid_id uuid,
  order_id uuid unique references public.orders(id),
  supplier_id uuid references public.official_suppliers(id),
  wholesale_cents integer not null,
  shipping_cents integer not null,
  fulfillment_cents integer not null,
  is_dropship boolean not null,
  supplier_snapshot jsonb,
  sneaker_title text not null,
  sneaker_size numeric(4,1) not null,
  sneaker_size_system text not null,
  sneaker_photo text not null,
  check((mode='live')=(room_id is not null)),
  check(ends_at>created_at and ends_at<=created_at+case mode when 'live' then interval '10 minutes' else interval '24 hours' end),
  check((status in ('capture_pending','captured') and winner_bid_id is not null and order_id is not null)
    or (status in ('open','closing','no_winner') and winner_bid_id is null and order_id is null)
    or status='expired')
);
create unique index official_preview_single_listing on public.official_preview_auctions(listing_id)
  where status not in ('captured','expired');
create unique index official_preview_single_room on public.official_preview_auctions(room_id)
  where room_id is not null and status not in ('captured','expired');
create index official_preview_auction_due on public.official_preview_auctions(ends_at)
  where status not in ('captured','expired');

create table public.official_preview_bids (
  bid_id uuid primary key,
  auction_id uuid not null references public.official_preview_auctions(id),
  bidder_id uuid not null references public.marketplace_profiles(id),
  amount_cents integer not null check(amount_cents between 500 and 1000000),
  stripe_customer_id text not null check(stripe_customer_id~'^cus_[A-Za-z0-9]{1,100}$'),
  stripe_payment_method_id text not null check(stripe_payment_method_id~'^pm_[A-Za-z0-9]{1,100}$'),
  stripe_intent_id text unique check(stripe_intent_id~'^pi_[A-Za-z0-9]{1,100}$'),
  capture_before timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  accepted_at timestamptz,
  shipping jsonb not null,
  status text not null default 'pending' check(status in ('pending','held','releasing','released','winner','captured')),
  unique(auction_id,bid_id)
);
alter table public.official_preview_auctions add foreign key(id,winner_bid_id)
  references public.official_preview_bids(auction_id,bid_id);
create unique index official_preview_one_bidder_hold on public.official_preview_bids(auction_id,bidder_id)
  where status in ('pending','held','releasing','winner');
create unique index official_preview_one_high_hold on public.official_preview_bids(auction_id) where status='held';
create index official_preview_auction_bid_work on public.official_preview_bids(auction_id,status,created_at);

alter table public.orders add column official_preview_auction_id uuid unique references public.official_preview_auctions(id),
  add constraint official_preview_order_sandbox_only check (official_preview_auction_id is null or
    (is_official and payment_livemode is false and stripe_session_id is null and fee_cents=0 and stripe_account_id=''));

-- A remaining physical unit still uses legacy hosted Buy Now even for the
-- same buyer/SKU; that selector and index must not reuse a winner's order.
drop index public.one_official_pending_per_buyer;
create unique index one_official_pending_per_buyer on public.orders(listing_id,buyer_id)
  where is_official and official_preview_auction_id is null and status='pending';
create or replace function public.reserve_market_checkout(p_user uuid, p_listing uuid, p_room uuid,
  p_livemode boolean, p_official_enabled boolean)
returns public.orders language plpgsql security invoker set search_path = '' as $$
declare
  item public.sneaker_listings;
  stock public.official_inventory;
  purchase public.orders;
begin
  -- The existing live path locks the room before it locks the listing.
  if p_room is not null then
    purchase := public.reserve_checkout(p_user,p_listing,p_room);
  else
    select * into item from public.sneaker_listings where id = p_listing for update;
    if not coalesce(item.is_official,false) then
      purchase := public.reserve_checkout(p_user,p_listing,p_room);
    else
      if not p_official_enabled or item.seller_id = p_user then raise exception 'Official checkout is unavailable'; end if;
      select * into purchase from public.orders
        where listing_id = p_listing and buyer_id = p_user and is_official and status = 'pending'
          and official_preview_auction_id is null;
      if found then
        if purchase.payment_livemode is distinct from p_livemode then raise exception 'Checkout payment mode changed'; end if;
        return purchase;
      end if;
      select * into stock from public.official_inventory where listing_id = p_listing for update;
      if not found or not stock.enabled or stock.available_units < 1 or item.status <> 'active' then
        raise exception 'This official drop is out of stock';
      end if;
      if stock.supplier_id is not null and not exists (
        select 1 from public.official_suppliers where id = stock.supplier_id and approved and active for share
      ) then raise exception 'This official drop is temporarily unavailable'; end if;

      insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
        checkout_expires_at,is_official,payment_livemode,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
      values (p_listing,p_user,item.seller_id,item.price_cents,0,'',clock_timestamp()+interval '55 minutes',
        true,p_livemode,concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1])
      returning * into purchase;
      insert into public.official_order_details(order_id,supplier_id,wholesale_cents,shipping_cents,fulfillment_cents)
      values (purchase.id,stock.supplier_id,stock.wholesale_cents,stock.shipping_cents,stock.fulfillment_cents);
      update public.official_inventory set available_units = available_units - 1 where listing_id = p_listing;
      if stock.available_units = 1 then
        update public.sneaker_listings set status = 'queued' where id = p_listing;
      end if;
      return purchase;
    end if;
  end if;

  if purchase.payment_livemode is not null and purchase.payment_livemode is distinct from p_livemode then
    raise exception 'Checkout payment mode changed';
  end if;
  -- Legacy sessions have their mode in their Stripe session ID.
  if purchase.payment_livemode is null and purchase.stripe_session_id is null then
    update public.orders set payment_livemode = p_livemode where id = purchase.id returning * into purchase;
  end if;
  return purchase;
end
$$;

-- Standalone lot, not a second Buy Now inventory reservation. Only the lot
-- expiry RPC restores its unit, after every authorization is known terminal.
drop trigger restore_official_stock on public.orders;
create trigger restore_official_stock after update of status on public.orders for each row
  when (old.is_official and old.official_preview_auction_id is null and old.status='pending' and new.status='expired')
  execute function public.restore_official_stock();

alter table public.official_preview_auctions enable row level security;
alter table public.official_preview_bids enable row level security;
revoke all on public.official_preview_auctions,public.official_preview_bids from public,anon,authenticated,service_role;
grant select on public.official_preview_auctions,public.official_preview_bids to service_role;

create function public.official_preview_bid_work(b public.official_preview_bids)
returns jsonb language sql immutable set search_path='' as $$
  select to_jsonb(b)-'shipping'
$$;

-- Keep total stock bounded even if an admin edits Buy Now inventory while a
-- Preview unit is reserved. Existing listing locks serialize stock mutations.
create function public.guard_official_preview_inventory() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.available_units+(select count(*) from public.official_preview_auctions
    where listing_id=new.listing_id and status not in ('captured','expired'))+
    (select count(*) from public.orders where listing_id=new.listing_id and is_official
      and status='pending' and official_preview_auction_id is null)>10000 then
    raise exception 'Available stock plus pending reservations cannot exceed 10000';
  end if;
  return new;
end $$;
create trigger guard_official_preview_inventory before insert or update of available_units on public.official_inventory
  for each row execute function public.guard_official_preview_inventory();

create function public.official_preview_auction_can_trade(a public.official_preview_auctions,p_buyer uuid)
returns boolean language sql volatile set search_path='' as $$
  select public.marketplace_listing_allows_new_trade(a.listing_id,p_buyer)
    and not public.marketplace_user_trade_restricted(a.seller_id)
    and (p_buyer is null or not public.marketplace_user_trade_restricted(p_buyer))
    and exists(select 1 from public.sneaker_listings l join public.official_inventory i on i.listing_id=l.id
      where l.id=a.listing_id and l.is_official and l.seller_id=a.seller_id and l.is_dropship=a.is_dropship
        and i.enabled and i.supplier_id is not distinct from a.supplier_id)
    and (a.supplier_id is null or exists(select 1 from public.official_suppliers
      where id=a.supplier_id and active and approved))
    and (a.room_id is null or (not public.marketplace_user_live_restricted(a.seller_id) and exists(select 1 from public.live_streams r
      where r.id=a.room_id and r.seller_id=a.seller_id and r.status='live' and r.moderation_ended_at is null)))
$$;

create function public.create_official_preview_auction(p_listing_id uuid,p_admin_id uuid,p_ends_at timestamptz,
  p_opening_cents integer,p_mode text,p_room_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.sneaker_listings; i public.official_inventory; a public.official_preview_auctions;
  snapshot jsonb; moment timestamptz;
begin
  -- Permission to call is server-only; handler verifies configured admin.
  select * into l from public.sneaker_listings where id=p_listing_id for update;
  if not found or l.seller_id is distinct from p_admin_id or not l.is_official or l.listing_type<>'buy_now'
    or l.status<>'active' or public.marketplace_user_trade_restricted(p_admin_id)
    or not public.marketplace_listing_allows_new_trade(p_listing_id,null) then
    raise exception 'Choose an eligible Official listing owned by this administrator';
  end if;
  select * into i from public.official_inventory where listing_id=p_listing_id for update;
  if not found or not i.enabled or i.available_units<1 or (i.supplier_id is not null and not exists(
    select 1 from public.official_suppliers where id=i.supplier_id and approved and active for share
  )) then raise exception 'Official inventory is not available'; end if;
  if p_mode is null or p_mode not in ('live','timed') or (p_mode='live') is distinct from (p_room_id is not null)
    or (p_room_id is not null and (public.marketplace_user_live_restricted(p_admin_id) or not exists(select 1 from public.live_streams r
      where r.id=p_room_id and r.status='live' and r.seller_id=p_admin_id and r.moderation_ended_at is null))) then
    raise exception 'An eligible room owned by this administrator is required for a live auction';
  end if;
  if exists(select 1 from public.official_preview_auctions where status not in ('captured','expired')
    and (listing_id=p_listing_id or room_id=p_room_id)) then raise exception 'An Official auction is already unresolved'; end if;
  if l.is_dropship then
    select to_jsonb(s)||jsonb_build_object('shipping_min_days',l.shipping_min_days,'shipping_max_days',l.shipping_max_days)
      into snapshot from soldkicks_fulfillment_private.listing_suppliers s where s.listing_id=l.id;
    if snapshot is null or i.supplier_id is null then raise exception 'Approved supplier fulfillment is required'; end if;
  end if;
  moment:=clock_timestamp();
  if p_ends_at is null or p_ends_at<=moment or p_ends_at>moment+(case p_mode when 'live' then interval '10 minutes' else interval '24 hours' end)
    or not coalesce(p_opening_cents between 500 and 1000000,false) then raise exception 'Invalid auction end or opening amount'; end if;
  update public.official_inventory set available_units=available_units-1 where listing_id=l.id;
  if i.available_units=1 then update public.sneaker_listings set status='queued' where id=l.id; end if;
  insert into public.official_preview_auctions(listing_id,seller_id,room_id,mode,opening_cents,created_at,ends_at,
    supplier_id,wholesale_cents,shipping_cents,fulfillment_cents,is_dropship,supplier_snapshot,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
  values(l.id,p_admin_id,p_room_id,p_mode,p_opening_cents,moment,p_ends_at,
    i.supplier_id,i.wholesale_cents,i.shipping_cents,i.fulfillment_cents,l.is_dropship,snapshot,concat_ws(' ',l.brand,l.model_name),
    l.us_size,l.size_system,l.photo_urls[1]) returning * into a;
  return jsonb_build_object('status',a.status,'auction_id',a.id,'ends_at',a.ends_at,'mode',a.mode,'room_id',a.room_id);
end $$;

create function public.begin_official_preview_bid(p_auction_id uuid,p_bidder_id uuid,p_bid_id uuid,p_amount_cents integer,
  p_shipping jsonb,p_customer_id text,p_payment_method_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.official_preview_auctions; b public.official_preview_bids; addr jsonb; place jsonb;
begin
  select * into a from public.official_preview_auctions where id=p_auction_id for update;
  if not found then raise exception 'Official auction is unavailable'; end if;
  addr:=p_shipping->'address';
  if jsonb_typeof(p_shipping) is distinct from 'object' or jsonb_typeof(addr) is distinct from 'object'
    or length(p_shipping::text)>2000 or not coalesce(addr->>'country'='US',false)
    or not coalesce(addr->>'postal_code'~'^[0-9]{5}(-[0-9]{4})?$',false)
    or not coalesce(addr->>'state'~'^(AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)$',false)
    or not coalesce(length(trim(p_shipping->>'name')) between 1 and 100,false)
    or not coalesce(length(trim(addr->>'line1')) between 1 and 200,false)
    or not coalesce(length(trim(addr->>'city')) between 1 and 100,false)
    or length(coalesce(addr->>'line2',''))>200
    or concat_ws(' ',p_shipping->>'name',addr->>'line1',addr->>'line2',addr->>'city') ~ '[[:cntrl:]]' then
    raise exception 'A complete U.S. shipping address is required';
  end if;
  place:=jsonb_build_object('name',trim(p_shipping->>'name'),'address',jsonb_build_object('country','US',
    'line1',trim(addr->>'line1'),'line2',nullif(trim(addr->>'line2'),''),'city',trim(addr->>'city'),'state',addr->>'state','postal_code',addr->>'postal_code'));
  select * into b from public.official_preview_bids where bid_id=p_bid_id;
  if found then
    if row(b.auction_id,b.bidder_id,b.amount_cents,b.shipping,b.stripe_customer_id,b.stripe_payment_method_id)
      is distinct from row(p_auction_id,p_bidder_id,p_amount_cents,place,p_customer_id,p_payment_method_id) then
      raise exception 'Bid request does not match its original parameters';
    end if;
    return jsonb_build_object('status',b.status,'bid',public.official_preview_bid_work(b),'release',
      case when b.status='releasing' then jsonb_build_array(public.official_preview_bid_work(b)) else '[]'::jsonb end);
  end if;
  if a.status<>'open' or a.ends_at<=clock_timestamp() or p_bidder_id is null or p_bidder_id=a.seller_id
    or not public.official_preview_auction_can_trade(a,p_bidder_id) then raise exception 'Official auction is unavailable'; end if;
  if p_amount_cents is distinct from coalesce((select max(amount_cents)+500 from public.official_preview_bids
    where auction_id=a.id and accepted_at is not null),a.opening_cents) or p_amount_cents>1000000
    then raise exception 'Bid must match the current exact auction amount'; end if;
  if exists(select 1 from public.official_preview_bids where auction_id=a.id and bidder_id=p_bidder_id
    and status in ('pending','held','releasing','winner')) then raise exception 'This buyer already has a pending or active authorization'; end if;
  insert into public.official_preview_bids(bid_id,auction_id,bidder_id,amount_cents,shipping,stripe_customer_id,stripe_payment_method_id)
    values(p_bid_id,a.id,p_bidder_id,p_amount_cents,place,p_customer_id,p_payment_method_id) returning * into b;
  return jsonb_build_object('status',b.status,'bid',public.official_preview_bid_work(b),'release','[]'::jsonb);
end $$;

create function public.accept_official_preview_bid(p_auction_id uuid,p_bid_id uuid,p_intent_id text,p_amount_cents integer,
  p_capture_before timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.official_preview_auctions; b public.official_preview_bids; prior public.official_preview_bids; work jsonb:='[]'; moment timestamptz;
begin
  select * into a from public.official_preview_auctions where id=p_auction_id for update;
  select * into b from public.official_preview_bids where bid_id=p_bid_id and auction_id=p_auction_id for update;
  if not found or not coalesce(p_intent_id~'^pi_[A-Za-z0-9]{1,100}$',false) then raise exception 'Unknown authorization'; end if;
  if b.status='released' and b.stripe_intent_id is null then
    raise exception 'This request was closed with provider evidence that no authorization exists';
  end if;
  if b.status<>'pending' then
    if b.stripe_intent_id is distinct from p_intent_id then raise exception 'Authorization replay does not match'; end if;
    if b.status='releasing' then work:=jsonb_build_array(public.official_preview_bid_work(b)); end if;
    return jsonb_build_object('status',b.status,'bid',public.official_preview_bid_work(b),'release',work);
  end if;
  moment:=clock_timestamp();
  if p_amount_cents is distinct from b.amount_cents or p_capture_before is null or not isfinite(p_capture_before) or p_capture_before<a.ends_at+interval '1 hour'
    or a.status<>'open' or a.ends_at<=moment or not public.official_preview_auction_can_trade(a,b.bidder_id)
    or b.amount_cents is distinct from coalesce((select max(amount_cents)+500 from public.official_preview_bids
      where auction_id=a.id and accepted_at is not null),a.opening_cents) then
    update public.official_preview_bids set status='releasing',stripe_intent_id=p_intent_id,capture_before=p_capture_before
      where bid_id=b.bid_id returning * into b;
    work:=jsonb_build_array(public.official_preview_bid_work(b));
  else
    update public.official_preview_bids set status='releasing' where auction_id=a.id and status='held' returning * into prior;
    if found then work:=jsonb_build_array(public.official_preview_bid_work(prior)); end if;
    update public.official_preview_bids set status='held',stripe_intent_id=p_intent_id,capture_before=p_capture_before,accepted_at=moment
      where bid_id=b.bid_id returning * into b;
  end if;
  return jsonb_build_object('status',b.status,'bid',public.official_preview_bid_work(b),'release',work);
end $$;

create function public.close_official_preview_auction(p_auction_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.official_preview_auctions; b public.official_preview_bids; purchase uuid;
  work jsonb; pending jsonb;
begin
  select * into a from public.official_preview_auctions where id=p_auction_id for update;
  if not found then raise exception 'Official auction is unavailable'; end if;
  if a.ends_at<=clock_timestamp() and a.status in ('open','closing') then
    if exists(select 1 from public.official_preview_bids where auction_id=a.id and status='pending') then
      update public.official_preview_auctions set status='closing' where id=a.id returning * into a;
    else
      select * into b from public.official_preview_bids where auction_id=a.id and status='held' for update;
      if b.bid_id is null or b.capture_before<=clock_timestamp()+interval '30 seconds'
        or not public.official_preview_auction_can_trade(a,b.bidder_id) then
        update public.official_preview_bids set status='releasing' where auction_id=a.id and status='held';
        update public.official_preview_auctions set status='no_winner' where id=a.id returning * into a;
      else
        -- Reserve the exact order before any external capture. Subsequent
        -- moderation cannot erase a legitimately captured order. The
        -- dedicated discriminator forbids attaching a legacy Checkout Session.
        insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
          checkout_expires_at,is_official,payment_livemode,sneaker_title,sneaker_size,sneaker_size_system,
          sneaker_photo,official_preview_auction_id)
        values(a.listing_id,b.bidder_id,a.seller_id,b.amount_cents,0,'','infinity',true,false,a.sneaker_title,
          a.sneaker_size,a.sneaker_size_system,a.sneaker_photo,a.id) returning id into purchase;
        insert into public.official_order_details(order_id,supplier_id,wholesale_cents,shipping_cents,
          fulfillment_cents,payment_intent_id)
        values(purchase,a.supplier_id,a.wholesale_cents,a.shipping_cents,a.fulfillment_cents,b.stripe_intent_id);
        if a.is_dropship then
          update soldkicks_fulfillment_private.order_suppliers set
            supplier_name=a.supplier_snapshot->>'supplier_name',supplier_url=a.supplier_snapshot->>'supplier_url',
            supplier_sku=a.supplier_snapshot->>'supplier_sku',supplier_cost_cents=(a.supplier_snapshot->>'supplier_cost_cents')::integer,
            shipping_min_days=(a.supplier_snapshot->>'shipping_min_days')::smallint,
            shipping_max_days=(a.supplier_snapshot->>'shipping_max_days')::smallint
          where order_id=purchase;
          if not found then raise exception 'Missing frozen supplier order snapshot'; end if;
        end if;
        update public.official_preview_bids set status='winner' where bid_id=b.bid_id;
        update public.official_preview_auctions set status='capture_pending',winner_bid_id=b.bid_id,order_id=purchase
          where id=a.id returning * into a;
      end if;
    end if;
  end if;
  select * into b from public.official_preview_bids where bid_id=a.winner_bid_id and status in ('winner','captured');
  select coalesce(jsonb_agg(public.official_preview_bid_work(bo) order by bo.created_at,bo.bid_id),'[]')
    into work from public.official_preview_bids bo where auction_id=a.id and bo.status='releasing';
  select coalesce(jsonb_agg(public.official_preview_bid_work(bo) order by bo.created_at,bo.bid_id),'[]')
    into pending from public.official_preview_bids bo where auction_id=a.id and bo.status='pending';
  return jsonb_build_object('status',a.status,'winner',case when b.bid_id is null then null else public.official_preview_bid_work(b) end,
    'release',work,'pending',pending,'order_id',a.order_id);
end $$;

create function public.release_official_preview_bid(p_auction_id uuid,p_bid_id uuid,p_intent_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.official_preview_auctions; b public.official_preview_bids;
begin
  select * into a from public.official_preview_auctions where id=p_auction_id for update;
  select * into b from public.official_preview_bids where bid_id=p_bid_id and auction_id=p_auction_id for update;
  if not found or b.status not in ('pending','releasing','released','winner') or
    (b.status<>'pending' and b.stripe_intent_id is distinct from p_intent_id)
    or (b.status='winner' and a.status<>'capture_pending') then raise exception 'Release does not match settled authorization'; end if;
  -- Caller has verified terminal Stripe cancellation (or, for a pending
  -- request with no intent, definitive provider evidence that none was made).
  -- A timeout, API outage, metadata search miss or stale idempotency entry is
  -- not evidence. Keep pending if uncertain, and reconcile using the same key.
  if b.status<>'released' then
    update public.official_preview_bids set status='released',stripe_intent_id=p_intent_id
      where bid_id=b.bid_id returning * into b;
  end if;
  return jsonb_build_object('status',b.status,'bid',public.official_preview_bid_work(b));
end $$;

create function public.finalize_official_preview_auction(p_auction_id uuid,p_bid_id uuid,p_intent_id text,p_received_cents integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.official_preview_auctions; b public.official_preview_bids;
begin
  select * into a from public.official_preview_auctions where id=p_auction_id for update;
  select * into b from public.official_preview_bids where bid_id=p_bid_id and auction_id=p_auction_id for update;
  if not found or a.winner_bid_id is distinct from b.bid_id or b.stripe_intent_id is distinct from p_intent_id
    or b.amount_cents is distinct from p_received_cents or a.status not in ('capture_pending','captured')
    or b.status not in ('winner','captured') then raise exception 'Capture does not match the committed winner'; end if;
  if a.status='capture_pending' then
    -- The caller independently verifies succeeded, non-live USD PaymentIntent
    -- with exact stored bid/customer/method/amount and no transfer.
    update public.orders set status='awaiting_shipment',shipping=b.shipping,checkout_buyer_name=b.shipping->>'name'
      where id=a.order_id and official_preview_auction_id=a.id and status='pending' and payment_livemode is false;
    if not found then raise exception 'The committed Preview order is unavailable'; end if;
    update public.official_preview_bids set status='captured' where bid_id=b.bid_id;
    update public.official_preview_auctions set status='captured' where id=a.id;
  end if;
  return jsonb_build_object('status','captured','order_id',a.order_id);
end $$;

create function public.expire_official_preview_auction(p_auction_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.official_preview_auctions; restored boolean;
begin
  select * into a from public.official_preview_auctions where id=p_auction_id for update;
  if not found then raise exception 'Official auction is unavailable'; end if;
  if a.status='expired' then return jsonb_build_object('status','expired'); end if;
  if a.status not in ('no_winner','capture_pending') or exists(select 1 from public.official_preview_bids
    where auction_id=a.id and status<>'released') then raise exception 'Wait for terminal authorization evidence'; end if;
  perform 1 from public.sneaker_listings where id=a.listing_id for update;
  if a.order_id is not null then
    update public.orders set status='expired' where id=a.order_id and status='pending'
      and payment_livemode is false and official_preview_auction_id=a.id;
    if not found then raise exception 'The committed Preview order is unavailable for expiration'; end if;
  end if;
  update public.official_preview_auctions set status='expired' where id=a.id;
  update public.official_inventory set available_units=available_units+1 where listing_id=a.listing_id returning enabled into restored;
  if not found then raise exception 'Official inventory is unavailable for restoration'; end if;
  if restored then update public.sneaker_listings set status='active' where id=a.listing_id and moderated_at is null and live_moderated_at is null; end if;
  return jsonb_build_object('status','expired');
end $$;

revoke all on function public.official_preview_bid_work(public.official_preview_bids),
  public.official_preview_auction_can_trade(public.official_preview_auctions,uuid),
  public.guard_official_preview_inventory(),
  public.create_official_preview_auction(uuid,uuid,timestamptz,integer,text,uuid),
  public.begin_official_preview_bid(uuid,uuid,uuid,integer,jsonb,text,text),
  public.accept_official_preview_bid(uuid,uuid,text,integer,timestamptz),
  public.close_official_preview_auction(uuid),
  public.release_official_preview_bid(uuid,uuid,text),
  public.finalize_official_preview_auction(uuid,uuid,text,integer),
  public.expire_official_preview_auction(uuid) from public,anon,authenticated,service_role;
grant execute on function public.create_official_preview_auction(uuid,uuid,timestamptz,integer,text,uuid),
  public.begin_official_preview_bid(uuid,uuid,uuid,integer,jsonb,text,text),
  public.accept_official_preview_bid(uuid,uuid,text,integer,timestamptz),
  public.close_official_preview_auction(uuid),
  public.release_official_preview_bid(uuid,uuid,text),
  public.finalize_official_preview_auction(uuid,uuid,text,integer),
  public.expire_official_preview_auction(uuid) to service_role;
commit;
