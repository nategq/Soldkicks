-- Prospectively change the independent application fee only. No order or
-- authorization backfill; processing remains a separate nonbilling estimate.
create function public.marketplace_independent_platform_fee(p_amount integer)
returns integer language sql immutable strict set search_path='' as $$
  select ((p_amount::bigint * 590 + 5000) / 10000)::integer
$$;

revoke all on function public.marketplace_independent_platform_fee(integer) from public, anon, authenticated;
grant execute on function public.marketplace_independent_platform_fee(integer) to service_role;

create or replace function public.prepare_live_bid_hold(p_id uuid,p_user uuid,p_room uuid,p_listing uuid,p_mode boolean,p_round timestamptz,p_amount integer)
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
    values(p_id,p_listing,p_user,p_mode,p_round,p_amount,public.marketplace_independent_platform_fee(p_amount),destination) returning * into h;
  return h;
end $$;

create or replace function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; purchase public.orders; seller public.marketplace_profiles; amount integer; platform_fee integer; room public.live_streams; moment timestamptz;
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
  platform_fee := public.marketplace_independent_platform_fee(amount);
  if item.listing_type = 'live_auction' and item.live_auto_payment then
    -- The winning authorization pinned its platform fee with Stripe before
    -- capture. An older active hold must keep that exact fee after rollout.
    select h.fee_cents into platform_fee
    from public.live_bid_holds h
    join public.bids b on b.id = h.bid_id
    where h.listing_id = item.id and h.buyer_id = p_user
      and h.round_started_at = item.live_round_started_at
      and h.amount_cents = amount and h.destination = seller.stripe_account_id
      and h.stripe_intent_id is not null and h.released_at is null
      and b.listing_id = item.id and b.bidder_id = p_user and b.amount_cents = amount
    order by b.id desc limit 1;
    if not found then raise exception 'The winning card authorization is unavailable'; end if;
  end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
  values(p_listing,p_user,item.seller_id,amount,platform_fee,seller.stripe_account_id,clock_timestamp()+interval '45 minutes')
  returning * into purchase;
  return purchase;
end $$;
