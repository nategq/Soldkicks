-- DORMANT. Install only after the approved stock-gate candidate.
begin;
-- Lock only live-auction inventory. The canonical host publish path holds
-- this same listing lock while it checks outstanding legacy orders/holds.
create function soldkicks_auction_direct.legacy_listing_is_canonical(p_listing uuid)
returns boolean language plpgsql security definer set search_path='' as $fence$
begin
  perform 1 from public.sneaker_listings i where i.id=p_listing
    and i.listing_type='live_auction' and i.is_official is false and i.is_dropship is false for update;
  if not found then return false; end if;
  return exists(select 1 from soldkicks_auction_direct.due_rounds r
    where r.listing_id=p_listing and r.state in ('open','claimed'));
end;
$fence$;
revoke all on function soldkicks_auction_direct.legacy_listing_is_canonical(uuid) from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.reject_legacy_bid_on_canonical()
returns trigger language plpgsql security definer set search_path='' as $fence$
begin
  if soldkicks_auction_direct.legacy_listing_is_canonical(new.listing_id)
    then raise exception 'Use the auction room to bid on this item.'; end if;
  return new;
end;
$fence$;
revoke all on function soldkicks_auction_direct.reject_legacy_bid_on_canonical() from public,anon,authenticated,service_role;
create trigger canonical_fence_legacy_bid before insert or update of listing_id on public.bids
  for each row execute function soldkicks_auction_direct.reject_legacy_bid_on_canonical();
create trigger canonical_fence_legacy_hold before insert or update of listing_id on public.live_bid_holds
  for each row execute function soldkicks_auction_direct.reject_legacy_bid_on_canonical();

create function soldkicks_auction_direct.reject_legacy_order_on_canonical()
returns trigger language plpgsql security definer set search_path='' as $fence$
begin
  if not soldkicks_auction_direct.legacy_listing_is_canonical(new.listing_id) then return new; end if;
  if tg_op='UPDATE' then
    -- Status cleanup of old orders remains possible, but no rebinding to
    -- canonical inventory or new checkout state can be introduced.
    if new.listing_id is not distinct from old.listing_id and new.status is distinct from 'pending'
      then return new; end if;
  elsif new.status='awaiting_shipment' and exists(select 1 from soldkicks_auction_direct.winner_stock_reservations s
    where s.listing_id=new.listing_id) then
    -- The independently attested stock gate must match the full immutable
    -- signed terminal handoff and address before accepting this insert.
    if soldkicks_auction_direct.host_legacy_fences_ready() then return new; end if;
  end if;
  raise exception 'Checkout for this item is handled by its auction room.';
end;
$fence$;
revoke all on function soldkicks_auction_direct.reject_legacy_order_on_canonical() from public,anon,authenticated,service_role;
create trigger canonical_fence_legacy_order before insert or update of listing_id,status on public.orders
  for each row execute function soldkicks_auction_direct.reject_legacy_order_on_canonical();

-- PostgreSQL's internal trigger IDs bind the attestation to the actual
-- tables/functions; missing, replica-only, or disabled triggers fail closed.
create function soldkicks_auction_direct.host_legacy_fences_ready()
returns boolean language sql stable security definer set search_path='' as $ready$
  select count(*)=5
    from (values
      ('public.bids'::regclass,'canonical_fence_legacy_bid','soldkicks_auction_direct.reject_legacy_bid_on_canonical()'),
      ('public.live_bid_holds'::regclass,'canonical_fence_legacy_hold','soldkicks_auction_direct.reject_legacy_bid_on_canonical()'),
      ('public.orders'::regclass,'canonical_fence_legacy_order','soldkicks_auction_direct.reject_legacy_order_on_canonical()'),
      ('public.orders'::regclass,'winner_order_stock_fence','soldkicks_auction_direct.winner_order_stock_fence()'),
      ('public.live_bid_holds'::regclass,'winner_legacy_hold_fence','soldkicks_auction_direct.winner_legacy_hold_fence()')
    ) as f(tbl,trg,fun)
    join pg_catalog.pg_trigger t on t.tgrelid=f.tbl and t.tgname=f.trg
      and t.tgfoid=pg_catalog.to_regprocedure(f.fun) and t.tgenabled in ('O','A') and not t.tgisinternal
$ready$;
revoke all on function soldkicks_auction_direct.host_legacy_fences_ready() from public,anon,authenticated,service_role;
commit;
