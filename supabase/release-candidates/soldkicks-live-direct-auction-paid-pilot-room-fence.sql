-- Run in the single paid auction cutover after paid-pilot-admission.
-- Preserve legacy RPC signatures and service access for unrelated rooms. No
-- legacy handler may change a canonical paid room, even during a rollout or
-- after the presenter permit or the app environment is turned off.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';

create function public.soldkicks_auction_is_canonical_paid_room(p_room uuid)
returns boolean language sql stable security definer set search_path='' as $f$
  select exists(select 1 from soldkicks_auction_direct.host_rooms h
    where h.room_id=p_room and h.buyer_a is null and h.buyer_b is null)
$f$;
revoke all on function public.soldkicks_auction_is_canonical_paid_room(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_is_canonical_paid_room(uuid) to service_role;

create function soldkicks_auction_direct.guard_legacy_room(p_room uuid,p_seller uuid)
returns void language plpgsql set search_path='' as $f$
begin
  -- Same merchant-to-room locks used by the canonical room creation path.
  perform 1 from public.marketplace_profiles s where s.id=p_seller for update;
  perform 1 from public.live_streams r where r.id=p_room and r.seller_id=p_seller for update;
  if public.soldkicks_auction_is_canonical_paid_room(p_room) then
    raise exception 'Use Pilot Studio to manage a paid auction room';
  end if;
end
$f$;
revoke all on function soldkicks_auction_direct.guard_legacy_room(uuid,uuid) from public,anon,authenticated,service_role;

alter function public.start_marketplace_live_room(uuid,uuid) set schema soldkicks_auction_direct;
revoke all on function soldkicks_auction_direct.start_marketplace_live_room(uuid,uuid)
  from public,anon,authenticated,service_role;
create function public.start_marketplace_live_room(p_room uuid,p_seller uuid)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
  perform soldkicks_auction_direct.guard_legacy_room(p_room,p_seller);
  return soldkicks_auction_direct.start_marketplace_live_room(p_room,p_seller);
end
$f$;
revoke all on function public.start_marketplace_live_room(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.start_marketplace_live_room(uuid,uuid) to service_role;

alter function public.finish_live_room(uuid,uuid) set schema soldkicks_auction_direct;
revoke all on function soldkicks_auction_direct.finish_live_room(uuid,uuid)
  from public,anon,authenticated,service_role;
create function public.finish_live_room(p_room uuid,p_seller uuid)
returns void language plpgsql security definer set search_path='' as $f$
begin
  perform soldkicks_auction_direct.guard_legacy_room(p_room,p_seller);
  perform soldkicks_auction_direct.finish_live_room(p_room,p_seller);
end
$f$;
revoke all on function public.finish_live_room(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.finish_live_room(uuid,uuid) to service_role;

alter function public.end_flash_bid(uuid,uuid,uuid) set schema soldkicks_auction_direct;
revoke all on function soldkicks_auction_direct.end_flash_bid(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
create function public.end_flash_bid(p_room uuid,p_seller uuid,p_listing uuid)
returns integer language plpgsql security definer set search_path='' as $f$
begin
  perform soldkicks_auction_direct.guard_legacy_room(p_room,p_seller);
  return soldkicks_auction_direct.end_flash_bid(p_room,p_seller,p_listing);
end
$f$;
revoke all on function public.end_flash_bid(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.end_flash_bid(uuid,uuid,uuid) to service_role;

alter function public.start_flash_bid(uuid,uuid,uuid,integer,integer) set schema soldkicks_auction_direct;
revoke all on function soldkicks_auction_direct.start_flash_bid(uuid,uuid,uuid,integer,integer)
  from public,anon,authenticated,service_role;
create function public.start_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer)
returns void language plpgsql security definer set search_path='' as $f$
begin
  perform soldkicks_auction_direct.guard_legacy_room(p_room,p_seller);
  perform soldkicks_auction_direct.start_flash_bid(p_room,p_seller,p_listing,p_seconds,p_price_cents);
end
$f$;
revoke all on function public.start_flash_bid(uuid,uuid,uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.start_flash_bid(uuid,uuid,uuid,integer,integer) to service_role;

alter function public.start_flash_bid_with_promo(uuid,uuid,uuid,integer,integer,text) set schema soldkicks_auction_direct;
revoke all on function soldkicks_auction_direct.start_flash_bid_with_promo(uuid,uuid,uuid,integer,integer,text)
  from public,anon,authenticated,service_role;
create function public.start_flash_bid_with_promo(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer,p_promo text)
returns void language plpgsql security definer set search_path='' as $f$
begin
  perform soldkicks_auction_direct.guard_legacy_room(p_room,p_seller);
  perform soldkicks_auction_direct.start_flash_bid_with_promo(p_room,p_seller,p_listing,p_seconds,p_price_cents,p_promo);
end
$f$;
revoke all on function public.start_flash_bid_with_promo(uuid,uuid,uuid,integer,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.start_flash_bid_with_promo(uuid,uuid,uuid,integer,integer,text) to service_role;

alter function public.start_automatic_flash_bid(uuid,uuid,uuid,integer,integer,text) set schema soldkicks_auction_direct;
revoke all on function soldkicks_auction_direct.start_automatic_flash_bid(uuid,uuid,uuid,integer,integer,text)
  from public,anon,authenticated,service_role;
create function public.start_automatic_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer,p_promo text)
returns void language plpgsql security definer set search_path='' as $f$
begin
  perform soldkicks_auction_direct.guard_legacy_room(p_room,p_seller);
  perform soldkicks_auction_direct.start_automatic_flash_bid(p_room,p_seller,p_listing,p_seconds,p_price_cents,p_promo);
end
$f$;
revoke all on function public.start_automatic_flash_bid(uuid,uuid,uuid,integer,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.start_automatic_flash_bid(uuid,uuid,uuid,integer,integer,text) to service_role;

commit;
