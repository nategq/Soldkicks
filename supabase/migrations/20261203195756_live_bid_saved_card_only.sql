begin;
set local lock_timeout = '5s';

-- Timed auction winners provide payment details at checkout. Live bids retain the saved-card check.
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

commit;
