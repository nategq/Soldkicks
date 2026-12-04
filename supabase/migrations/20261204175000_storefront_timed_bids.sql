begin;
set local lock_timeout = '5s';

-- Null scheduling fields preserve all existing listings, including legacy timed auctions.
alter table public.sneaker_listings
  add column storefront_starts_at timestamptz,
  add column storefront_duration_seconds integer,
  add column storefront_relisted_from uuid references public.sneaker_listings(id),
  add constraint storefront_timed_bid_shape check (
    (storefront_starts_at is null and storefront_duration_seconds is null and storefront_relisted_from is null)
    or (
      storefront_starts_at is not null and pg_catalog.isfinite(storefront_starts_at)
      and storefront_duration_seconds is not null and storefront_duration_seconds between 30 and 604800
      and ends_at is not null and ends_at = storefront_starts_at + storefront_duration_seconds * interval '1 second'
      and listing_type = 'timed_auction' and status = 'active'
      and not is_official and not is_dropship and stream_id is null
      and not live_auto_payment and live_round_started_at is null and buy_now_cents is null
      and (high_bidder_id is null) = (high_bid_cents is null)
      and (high_bid_cents is null or high_bid_cents between price_cents and 1000000)
      and (storefront_relisted_from is null or storefront_relisted_from <> id)
    )
  );

create unique index storefront_timed_bid_one_successor
  on public.sneaker_listings(storefront_relisted_from)
  where storefront_relisted_from is not null;

-- No scheduled card, bidder history or listing details are visible before the
-- opening timestamp, except to its owner. Existing permissive policies remain.
create policy storefront_timed_bid_public_after_start on public.sneaker_listings
  as restrictive for select to anon, authenticated
  using (
    storefront_starts_at is null or storefront_starts_at <= statement_timestamp()
    or seller_id = (select auth.uid())
  );

create function public.guard_storefront_timed_bid() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op = 'INSERT' then
    if new.storefront_starts_at is not null and current_user in ('anon','authenticated') then
      raise exception 'Use the seller studio to publish a timed storefront bid';
    end if;
    return new;
  end if;

  if old.storefront_starts_at is null then
    if tg_op = 'DELETE' then return old; end if;
    if new.storefront_starts_at is not null then
      raise exception 'Publish a new listing to create a timed storefront bid';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' or current_user in ('anon','authenticated') then
    raise exception 'A published storefront bid is locked. Relist it after it closes.';
  end if;

  -- Only the leading bid fields may change. In particular no server-assisted
  -- edit, conversion to live/fixed-price, or reset can move the deadline.
  if (to_jsonb(new) - 'high_bidder_id' - 'high_bid_cents')
      is distinct from (to_jsonb(old) - 'high_bidder_id' - 'high_bid_cents') then
    raise exception 'A published storefront bid is locked. Relist it after it closes.';
  end if;
  return new;
end $$;

revoke execute on function public.guard_storefront_timed_bid() from public,anon,authenticated;
create trigger guard_storefront_timed_bid before insert or update or delete on public.sneaker_listings
  for each row execute function public.guard_storefront_timed_bid();

create function public.place_storefront_bid(p_user uuid,p_listing uuid,p_amount_cents integer)
returns public.bids language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  placed public.bids;
  moment timestamptz;
  amount integer;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  moment := clock_timestamp();
  if item.id is null or item.storefront_starts_at is null or item.listing_type<>'timed_auction'
     or item.status<>'active' then raise exception 'This storefront bid is unavailable'; end if;
  if item.storefront_starts_at>moment then raise exception 'This storefront bid has not started'; end if;
  if item.ends_at<=moment then raise exception 'This storefront bid has closed'; end if;
  if p_user is null or item.seller_id=p_user or item.high_bidder_id=p_user then
    raise exception 'You cannot place this bid';
  end if;
  if not exists(select 1 from public.marketplace_profiles where id=p_user and has_payment_method) then
    raise exception 'Save a card in your profile before bidding';
  end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status not in ('expired','failed','cancelled')) then
    raise exception 'Checkout is in progress or already complete';
  end if;
  amount := coalesce(item.high_bid_cents+500,item.price_cents);
  if amount>1000000 then raise exception 'Maximum bid reached'; end if;
  if p_amount_cents is distinct from amount then
    raise exception 'The bid changed. Refresh to see the current bid amount.';
  end if;

  insert into public.bids(listing_id,bidder_id,amount_cents,created_at)
    values(p_listing,p_user,amount,moment) returning * into placed;
  update public.sneaker_listings set high_bid_cents=amount,high_bidder_id=p_user where id=p_listing;
  return placed;
end $$;

create function public.relist_storefront_bid(
  p_seller uuid,p_listing uuid,p_starts_at timestamptz,p_duration_seconds integer
)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  successor uuid;
  moment timestamptz;
  starts timestamptz;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  moment := clock_timestamp();
  if item.id is null or item.seller_id is distinct from p_seller or item.storefront_starts_at is null
     or item.status<>'active' then raise exception 'This storefront bid is unavailable'; end if;
  if item.ends_at>moment then raise exception 'Wait until the storefront bid has closed'; end if;
  if not exists(select 1 from public.marketplace_profiles where id=p_seller and seller_verified) then
    raise exception 'Complete seller verification before relisting';
  end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status not in ('expired','failed','cancelled')) then
    raise exception 'This listing already has a checkout or an order';
  end if;
  if exists(select 1 from public.sneaker_listings where storefront_relisted_from=p_listing) then
    raise exception 'This storefront bid has already been relisted';
  end if;
  if p_duration_seconds is null or p_duration_seconds not between 30 and 604800 then
    raise exception 'Choose a duration from 30 seconds to 7 days';
  end if;
  if p_starts_at is not null and (not pg_catalog.isfinite(p_starts_at) or p_starts_at<moment-interval '5 seconds') then
    raise exception 'Choose a start time in the future or start now';
  end if;
  starts := greatest(moment,p_starts_at);

  -- Copy merchandise, not bids, payments, ownership, or the old timer.
  insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,size_system,
    main_color,us_size,condition,box_status,photo_urls,listing_type,price_cents,status,
    description,retail_price_cents,product_category,apparel_size,storefront_starts_at,
    storefront_duration_seconds,ends_at,storefront_relisted_from)
  values(p_seller,item.brand,item.model_name,item.style_code_sku,item.size_system,
    item.main_color,item.us_size,item.condition,item.box_status,item.photo_urls,'timed_auction',
    item.price_cents,'active',item.description,item.retail_price_cents,item.product_category,
    item.apparel_size,starts,p_duration_seconds,starts+p_duration_seconds*interval '1 second',item.id)
  returning id into successor;
  return successor;
end $$;

revoke execute on function public.place_storefront_bid(uuid,uuid,integer),
  public.relist_storefront_bid(uuid,uuid,timestamptz,integer) from public,anon,authenticated;
grant execute on function public.place_storefront_bid(uuid,uuid,integer),
  public.relist_storefront_bid(uuid,uuid,timestamptz,integer) to service_role;

-- Existing 2-argument overloads and marketplace wrappers call the guarded
-- 3-argument functions. Apart from the managed-lane guard, preserve both bodies.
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

create or replace function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; purchase public.orders; seller public.marketplace_profiles; amount integer; room public.live_streams; moment timestamptz;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.storefront_starts_at is not null then raise exception 'Storefront bid checkout is not available in preview'; end if;
  if item.id is null or item.is_official or item.status <> 'active' or item.seller_id=p_user then raise exception 'Listing is unavailable'; end if;
  select * into purchase from public.orders where listing_id=p_listing and status='pending';
  if purchase.id is not null then
    if purchase.buyer_id <> p_user then raise exception 'Another checkout is in progress'; end if;
    return purchase;
  end if;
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
  values(p_listing,p_user,item.seller_id,amount,round(amount*0.07),seller.stripe_account_id,clock_timestamp()+interval '45 minutes')
  returning * into purchase;
  return purchase;
end $$;

commit;
