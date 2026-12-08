create function public.storefront_start_is_suppressed(uuid) returns boolean language sql as $$select false$$;
create function public.guard_unmoderated_listing(p_listing uuid) returns void language plpgsql security definer set search_path='' as $$declare hidden timestamptz; begin select l.moderated_at into hidden from public.sneaker_listings l where l.id=p_listing for share; if hidden is not null then raise exception 'This listing is unavailable'; end if; end$$;
create function public.marketplace_listing_allows_new_trade(p_listing uuid,p_buyer uuid) returns boolean language sql stable set search_path='' as $$select exists(select 1 from public.sneaker_listings l where l.id=p_listing and l.moderated_at is null and l.live_moderated_at is null and not public.storefront_start_is_suppressed(l.id) and not public.marketplace_account_is_banned(l.seller_id) and (p_buyer is null or not public.marketplace_account_is_banned(p_buyer)))$$;
CREATE OR REPLACE FUNCTION public.guard_moderated_live_pin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.pinned_listing_id is not null then
    perform public.guard_unmoderated_listing(new.pinned_listing_id);
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_seller_listing_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if exists(select 1 from public.orders where listing_id=old.id and status='pending') then
    raise exception 'This listing has a checkout in progress';
  end if;
  if old.status <> 'sold' and old.high_bidder_id is not null then
    raise exception 'This listing has an unsettled bid';
  end if;
  if exists(select 1 from public.live_streams where pinned_listing_id=old.id and status='live') then
    raise exception 'Unpin this listing or end the live room before changing it';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  -- Older US listings can keep their original size when other details change.
  if (new.size_system,new.us_size) is distinct from (old.size_system,old.us_size)
    and new.size_system = 'US' and (new.us_size not between 4 and 16 or mod(new.us_size,0.5) <> 0) then
    raise exception using errcode='23514', message='Choose a US size from 4 to 16 in half sizes';
  end if;
  if new.listing_type is distinct from old.listing_type then
    if new.listing_type not in ('buy_now','live_auction') then
      raise exception 'Choose fixed price or queue for live';
    end if;
    if old.status <> 'sold' then
      new.status := case when new.listing_type='live_auction' then 'queued' else 'active' end;
      new.ends_at := null;
      new.stream_id := null;
      new.buy_now_cents := null;
    end if;
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.reset_live_moderation_on_new_round()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.live_moderated_at is not null and old.listing_type='live_auction' and old.status='queued'
     and new.status='active' and new.stream_id is not null and new.stream_id is distinct from old.stream_id then
    new.live_moderated_at:=null;
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.check_order_inventory_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.is_official is distinct from (select is_official from public.sneaker_listings where id = new.listing_id) then
    raise exception 'Listing ownership changed or checkout is unavailable';
  end if;
  return new;
end
$function$
;
CREATE OR REPLACE FUNCTION public.guard_moderated_checkout_binding()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.marketplace_listing_allows_new_trade(new.listing_id,new.buyer_id) then
    raise exception 'This listing is unavailable';
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.guard_listing_transaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.guard_unmoderated_listing(new.listing_id);
  if tg_table_name='bids' then
    if not public.marketplace_listing_allows_new_trade(new.listing_id,new.bidder_id)
      or public.marketplace_user_trade_restricted(new.bidder_id) then
      raise exception 'This listing is unavailable or the account is restricted from bidding';
    end if;
  elsif not public.marketplace_listing_allows_new_trade(new.listing_id,new.buyer_id) then
    raise exception 'This listing is unavailable';
  elsif tg_table_name='live_bid_holds' and public.marketplace_user_trade_restricted(new.buyer_id) then
    raise exception 'This account is restricted from bidding';
  end if;
  return new;
end $function$
;
CREATE OR REPLACE FUNCTION public.hold_declined_live_checkout()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.status='pending' and exists (
    select 1 from public.orders
    where listing_id=new.listing_id and live_payment_declined_at is not null
      and live_payment_relisted_at is null and status in ('pending','expired')
  ) then raise exception 'This live auction payment is under review. Please wait for the seller.'; end if;
  return new;
end $function$
;
CREATE TRIGGER guard_moderated_room_repin BEFORE UPDATE OF pinned_listing_id ON public.live_streams FOR EACH ROW WHEN (((old.pinned_listing_id IS DISTINCT FROM new.pinned_listing_id) AND (new.pinned_listing_id IS NOT NULL))) EXECUTE FUNCTION guard_moderated_live_pin();
CREATE TRIGGER guard_seller_listing_change BEFORE DELETE OR UPDATE ON public.sneaker_listings FOR EACH ROW WHEN ((CURRENT_USER = 'authenticated'::name)) EXECUTE FUNCTION guard_seller_listing_change();
CREATE TRIGGER marketplace_live_moderation_new_round BEFORE UPDATE ON public.sneaker_listings FOR EACH ROW EXECUTE FUNCTION reset_live_moderation_on_new_round();
CREATE TRIGGER check_order_inventory_owner BEFORE INSERT ON public.orders FOR EACH ROW WHEN ((new.listing_id IS NOT NULL)) EXECUTE FUNCTION check_order_inventory_owner();
CREATE TRIGGER guard_moderated_order_checkout_binding BEFORE UPDATE OF stripe_session_id ON public.orders FOR EACH ROW WHEN (((old.stripe_session_id IS NULL) AND (new.stripe_session_id IS NOT NULL) AND (new.listing_id IS NOT NULL) AND (new.status = 'pending'::text))) EXECUTE FUNCTION guard_moderated_checkout_binding();
CREATE TRIGGER guard_moderated_order_insert BEFORE INSERT ON public.orders FOR EACH ROW WHEN ((new.listing_id IS NOT NULL)) EXECUTE FUNCTION guard_listing_transaction();
CREATE TRIGGER hold_declined_live_checkout BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION hold_declined_live_checkout();
