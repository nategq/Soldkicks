begin;

drop policy listings_read on public.sneaker_listings;
create policy listings_read on public.sneaker_listings for select using (
  seller_id = (select auth.uid())
  or (listing_type <> 'live_auction' and status <> 'queued')
  or (listing_type = 'live_auction' and status <> 'queued' and (
    high_bidder_id = (select auth.uid())
    or exists (
      select 1 from public.live_streams room
      where room.id = stream_id and room.status = 'live' and room.pinned_listing_id = sneaker_listings.id
    )
  ))
);

-- Keep the award separate from payment. The closed listing holds the winning bid
-- until checkout completes, when the existing Stripe webhook marks it sold.
create function public.end_flash_bid(p_room uuid,p_seller uuid,p_listing uuid) returns integer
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

create function public.start_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer) returns void
language plpgsql security invoker set search_path = '' as $$
declare room public.live_streams; pinned public.sneaker_listings; item public.sneaker_listings;
begin
  if (p_seconds is not null and p_seconds not in (15,30,60))
     or p_price_cents is null or p_price_cents not between 500 and 1000000 then
    raise exception 'Choose a flash bid duration and a starting price between $5 and $10,000';
  end if;
  select * into room from public.live_streams where id=p_room and seller_id=p_seller and status='live' for update;
  if room.id is null then raise exception 'Start broadcasting before pinning'; end if;
  select * into pinned from public.sneaker_listings where id=room.pinned_listing_id for update;
  if pinned.listing_type='live_auction' and pinned.status='active' then
    if pinned.ends_at is null or pinned.ends_at>clock_timestamp() then
      raise exception 'End the current flash bid before starting the next one';
    end if;
    if pinned.high_bidder_id is null then
      perform public.end_flash_bid(p_room,p_seller,pinned.id);
    end if;
  end if;
  select * into item from public.sneaker_listings
    where id=p_listing and seller_id=p_seller and listing_type='live_auction' and status='queued' for update;
  if item.id is null then raise exception 'Choose a sneaker from your live queue'; end if;
  update public.sneaker_listings set status='active',stream_id=p_room,price_cents=p_price_cents,buy_now_cents=null,
    ends_at=case when p_seconds is not null then clock_timestamp()+make_interval(secs=>p_seconds) end
    where id=item.id;
  update public.live_streams set pinned_listing_id=item.id where id=p_room;
end $$;

create function public.finish_live_room(p_room uuid,p_seller uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare room public.live_streams;
begin
  select * into room from public.live_streams where id=p_room and seller_id=p_seller for update;
  if room.id is null then raise exception 'Room is unavailable'; end if;
  if room.status='ended' then return; end if;
  if room.status='live' and exists (
    select 1 from public.sneaker_listings where id=room.pinned_listing_id and listing_type='live_auction' and status='active'
  ) then
    perform public.end_flash_bid(p_room,p_seller,room.pinned_listing_id);
  end if;
  update public.live_streams set status='ended' where id=p_room;
end $$;

-- Keep the prior signature available during a migration-first rollout.
create or replace function public.pin_listing(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer) returns void
language sql security invoker set search_path = '' as $$
  select public.start_flash_bid(p_room,p_seller,p_listing,p_seconds,(
    select price_cents from public.sneaker_listings where id=p_listing and seller_id=p_seller
  ));
$$;

revoke execute on function public.end_flash_bid(uuid,uuid,uuid), public.start_flash_bid(uuid,uuid,uuid,integer,integer),
  public.finish_live_room(uuid,uuid) from public, anon, authenticated;
grant execute on function public.end_flash_bid(uuid,uuid,uuid), public.start_flash_bid(uuid,uuid,uuid,integer,integer),
  public.finish_live_room(uuid,uuid) to service_role;

create or replace function public.place_bid(p_user uuid, p_listing uuid, p_room uuid) returns public.bids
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
     or (item.ends_at is null and item.listing_type<>'live_auction') or item.ends_at <= moment then raise exception 'Auction is closed'; end if;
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
    ends_at=case when item.listing_type='timed_auction' and ends_at-moment < interval '10 seconds' then moment+interval '15 seconds' else ends_at end
    where id=p_listing;
  return placed;
end $$;
create or replace function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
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
