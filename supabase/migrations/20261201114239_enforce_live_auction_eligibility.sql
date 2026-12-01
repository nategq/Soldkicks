create function public.place_bid(p_user uuid, p_listing uuid, p_room uuid) returns public.bids
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; placed public.bids; moment timestamptz; amount integer; room public.live_streams;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  moment := clock_timestamp();
  if item.id is null or item.status <> 'active' or item.listing_type='buy_now'
     or item.ends_at is null or item.ends_at <= moment then raise exception 'Auction is closed'; end if;
  if item.listing_type='live_auction' then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.seller_id=p_user or item.high_bidder_id=p_user then raise exception 'You cannot place this bid'; end if;
  if not exists(select 1 from public.marketplace_profiles where id=p_user and has_payment_method) then raise exception 'Save a card in your profile before bidding'; end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status='pending') then raise exception 'Checkout is in progress'; end if;
  amount := coalesce(item.high_bid_cents+500,item.price_cents);
  if amount > 1000000 then raise exception 'Maximum bid reached'; end if;
  insert into public.bids(listing_id,bidder_id,amount_cents) values(p_listing,p_user,amount) returning * into placed;
  update public.sneaker_listings set high_bid_cents=amount, high_bidder_id=p_user,
    ends_at=case when ends_at-moment < interval '10 seconds' then moment+interval '15 seconds' else ends_at end
    where id=p_listing;
  return placed;
end $$;
create function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; purchase public.orders; seller public.marketplace_profiles; amount integer; room public.live_streams; moment timestamptz;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or item.status <> 'active' or item.seller_id=p_user then raise exception 'Listing is unavailable'; end if;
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
  elsif item.high_bidder_id is null then amount:=item.buy_now_cents;
  end if;
  if amount is null then raise exception 'Buy Now is unavailable'; end if;
  select * into seller from public.marketplace_profiles where id=item.seller_id;
  if not seller.seller_verified then raise exception 'Seller cannot accept payments'; end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
  values(p_listing,p_user,item.seller_id,amount,round(amount*0.07),seller.stripe_account_id,clock_timestamp()+interval '45 minutes')
  returning * into purchase;
  return purchase;
end $$;
-- Keep the previous deployment compatible during rollout or a Vercel rollback.
-- Its service-only RPC callers receive the same live/pinned eligibility checks.
create or replace function public.place_bid(p_user uuid, p_listing uuid) returns public.bids
language sql security invoker set search_path = '' as $$
  select * from public.place_bid(p_user,p_listing,(select stream_id from public.sneaker_listings where id=p_listing));
$$;
create or replace function public.reserve_checkout(p_user uuid, p_listing uuid) returns public.orders
language sql security invoker set search_path = '' as $$
  select * from public.reserve_checkout(p_user,p_listing,(select stream_id from public.sneaker_listings where id=p_listing));
$$;
revoke execute on function public.place_bid(uuid,uuid,uuid),public.reserve_checkout(uuid,uuid,uuid),
  public.place_bid(uuid,uuid),public.reserve_checkout(uuid,uuid) from public,anon,authenticated;
grant execute on function public.place_bid(uuid,uuid,uuid),public.reserve_checkout(uuid,uuid,uuid),
  public.place_bid(uuid,uuid),public.reserve_checkout(uuid,uuid) to service_role;
