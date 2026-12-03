begin;
set local lock_timeout='5s';

alter table public.orders
  add column live_payment_declined_at timestamptz,
  add column live_payment_relisted_at timestamptz;
alter table public.sneaker_listings add column live_round_started_at timestamptz;
alter table public.live_streams add column auction_promo text not null default ''
  check (char_length(auction_promo)<=40 and auction_promo !~ '[[:cntrl:]]');

create function public.start_flash_bid_with_promo(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer,p_promo text)
returns void language plpgsql security invoker set search_path='' as $$
declare promo text:=btrim(coalesce(p_promo,''));
begin
  if char_length(promo)>40 or promo ~ '[[:cntrl:]]' then
    raise exception 'Use a promo message of up to 40 characters';
  end if;
  perform public.start_flash_bid(p_room,p_seller,p_listing,p_seconds,p_price_cents);
  update public.live_streams set auction_promo=promo where id=p_room and seller_id=p_seller;
end $$;
revoke execute on function public.start_flash_bid_with_promo(uuid,uuid,uuid,integer,integer,text) from public,anon,authenticated;
grant execute on function public.start_flash_bid_with_promo(uuid,uuid,uuid,integer,integer,text) to service_role;

create index orders_live_decline_seller on public.orders(seller_id,live_payment_declined_at desc)
  where live_payment_declined_at is not null and live_payment_relisted_at is null;

-- Keep retries within the already-created Stripe session. Once it expires,
-- do not let a new session race the seller's decision to relist the pair.
create function public.hold_declined_live_checkout() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.status='pending' and exists (
    select 1 from public.orders
    where listing_id=new.listing_id and live_payment_declined_at is not null
      and live_payment_relisted_at is null and status in ('pending','expired')
  ) then raise exception 'This live auction payment is under review. Please wait for the seller.'; end if;
  return new;
end $$;
create trigger hold_declined_live_checkout before insert on public.orders
  for each row execute function public.hold_declined_live_checkout();

create function public.record_live_payment_decline(p_order uuid,p_session text,p_livemode boolean) returns void
language sql security invoker set search_path='' as $$
  update public.orders o set live_payment_declined_at=coalesce(o.live_payment_declined_at,clock_timestamp())
  from public.sneaker_listings s
  where o.id=p_order and o.stripe_session_id=p_session and o.payment_livemode=p_livemode
    and not o.is_official and o.status in ('pending','expired') and o.live_payment_relisted_at is null
    and s.id=o.listing_id and s.seller_id=o.seller_id and s.high_bidder_id=o.buyer_id
    and s.listing_type='live_auction' and s.status='active' and s.ends_at<=clock_timestamp()
    and not exists(select 1 from public.orders other where other.listing_id=s.id and other.id<>o.id and other.status<>'expired');
$$;

create function public.restart_declined_live_bid(p_order uuid,p_seller uuid,p_session text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare purchase public.orders; item public.sneaker_listings; room public.live_streams; original_room uuid;
begin
  select s.stream_id into original_room from public.orders o
    join public.sneaker_listings s on s.id=o.listing_id where o.id=p_order and o.seller_id=p_seller;
  if original_room is not null then
    select * into room from public.live_streams where id=original_room and seller_id=p_seller for update;
  end if;
  select s.* into item from public.orders o join public.sneaker_listings s on s.id=o.listing_id
    where o.id=p_order and o.seller_id=p_seller for update of s;
  select * into purchase from public.orders where id=p_order and seller_id=p_seller for update;
  if purchase.id is null or purchase.stripe_session_id is distinct from p_session
     or purchase.is_official or purchase.status not in ('pending','expired')
     or purchase.live_payment_declined_at is null or purchase.live_payment_relisted_at is not null
     or item.seller_id is distinct from p_seller or item.high_bidder_id is distinct from purchase.buyer_id
     or item.stream_id is distinct from original_room
     or item.listing_type<>'live_auction' or item.status<>'active'
     or item.ends_at is null or item.ends_at>clock_timestamp()
     or exists(select 1 from public.orders where listing_id=item.id and id<>p_order and status<>'expired')
  then raise exception 'This auction can no longer be restarted. Refresh your orders.'; end if;
  update public.orders set status='expired',live_payment_relisted_at=clock_timestamp() where id=p_order;
  update public.live_streams set pinned_listing_id=null where id=room.id and pinned_listing_id=item.id;
  update public.sneaker_listings set status='queued',stream_id=null,ends_at=null,
    high_bidder_id=null,high_bid_cents=null,live_round_started_at=clock_timestamp() where id=item.id;
  if room.status='live' and (room.pinned_listing_id is null or room.pinned_listing_id=item.id) then
    perform public.start_flash_bid(room.id,p_seller,item.id,30,item.price_cents);
    return true;
  end if;
  return false;
end $$;

revoke execute on function public.hold_declined_live_checkout(),public.record_live_payment_decline(uuid,text,boolean),
  public.restart_declined_live_bid(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.record_live_payment_decline(uuid,text,boolean),
  public.restart_declined_live_bid(uuid,uuid,text) to service_role;
commit;
