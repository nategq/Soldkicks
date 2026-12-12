-- Dormant Sandbox release candidate. Do not install on shared or Production DB.
-- Existing tables, auction timing, winner selection and runtime writers are
-- unchanged. Only the isolated fixture attaches the legacy write fence.
begin;

create table soldkicks_ordinary_auction_review.storefront_lane_owners (
  listing_id uuid primary key references public.sneaker_listings(id) on delete restrict,
  seller_id uuid not null,
  lane text not null check (lane in ('ordinary_storefront_sandbox','legacy')),
  bound_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_auction_review.storefront_lane_owners enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_lane_owners
  from public, anon, authenticated, service_role;

create function soldkicks_ordinary_auction_review.keep_storefront_lane_owner()
returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  raise exception 'Storefront lane ownership cannot be changed' using errcode = '55000';
end;
$fn$;
create trigger preserve_storefront_lane_row before update or delete
  on soldkicks_ordinary_auction_review.storefront_lane_owners for each row
  execute function soldkicks_ordinary_auction_review.keep_storefront_lane_owner();
create trigger preserve_storefront_lane_table before truncate
  on soldkicks_ordinary_auction_review.storefront_lane_owners for each statement
  execute function soldkicks_ordinary_auction_review.keep_storefront_lane_owner();

-- The canonical writer must call this in the transaction that creates a new
-- eligible, unpublished-to-bidders storefront auction. Strict pre-open checks
-- forbid converting existing bid/relist/order/settlement history in place.
-- The Sandbox environment itself must still be pinned by the future adapter.
create function soldkicks_ordinary_auction_review.bind_ordinary_storefront_lane(
  p_listing uuid, p_seller uuid, p_livemode boolean
) returns boolean language plpgsql security invoker set search_path = '' as $fn$
declare
  current_listing public.sneaker_listings%rowtype;
  lane_owner soldkicks_ordinary_auction_review.storefront_lane_owners%rowtype;
begin
  if p_listing is null or p_seller is null or p_livemode is distinct from false then return false; end if;
  select * into current_listing from public.sneaker_listings where id = p_listing for update;
  if not found or current_listing.seller_id is distinct from p_seller
    or current_listing.listing_type is distinct from 'timed_auction'
    or current_listing.storefront_starts_at is null
    or current_listing.is_official is distinct from false or current_listing.is_dropship is distinct from false
    or current_listing.ordinary_buy_now is distinct from false or current_listing.stream_id is not null
    or current_listing.listing_group_id is not null then return false; end if;

  select * into lane_owner from soldkicks_ordinary_auction_review.storefront_lane_owners
    where listing_id = p_listing;
  if found then
    return lane_owner.lane = 'ordinary_storefront_sandbox' and lane_owner.seller_id = p_seller;
  end if;

  if current_listing.status is distinct from 'active' or current_listing.moderated_at is not null
    or current_listing.storefront_starts_at <= clock_timestamp()
    or current_listing.ends_at is null or current_listing.ends_at <= current_listing.storefront_starts_at
    or current_listing.storefront_relisted_from is not null
    or current_listing.high_bidder_id is not null or current_listing.high_bid_cents is not null
    or exists (select 1 from public.bids where listing_id = p_listing)
    or exists (select 1 from public.orders where listing_id = p_listing)
    or exists (select 1 from public.storefront_preview_settlements where listing_id = p_listing)
    or exists (select 1 from public.sneaker_listings where storefront_relisted_from = p_listing)
    then return false; end if;

  -- UNIQUE is the mutual exclusion fence, not a read-only existence check.
  -- A concurrent legacy INSERT shares this key; if its write is invisible at
  -- a stricter isolation level PostgreSQL may abort rather than permit both.
  insert into soldkicks_ordinary_auction_review.storefront_lane_owners (listing_id, seller_id, lane)
    values (p_listing, p_seller, 'ordinary_storefront_sandbox') on conflict (listing_id) do nothing;
  select * into lane_owner from soldkicks_ordinary_auction_review.storefront_lane_owners
    where listing_id = p_listing;
  return coalesce(lane_owner.lane = 'ordinary_storefront_sandbox' and lane_owner.seller_id = p_seller, false);
end;
$fn$;

-- Designed for BEFORE INSERT/UPDATE OF listing_id on the two legacy tables.
-- The narrow definer must see the private lane for ordinary existing writer
-- roles, without granting those roles any routine or table access. This does
-- not create a trigger on an existing table. Do not mount before the full
-- runtime entry paths and existing active/expired ledger rows are reviewed.
create function soldkicks_ordinary_auction_review.guard_legacy_storefront_writer()
returns trigger language plpgsql security definer set search_path = '' as $fn$
declare
  current_listing public.sneaker_listings%rowtype;
  stored_lane text;
begin
  if tg_table_schema <> 'public' or tg_table_name not in ('storefront_preview_settlements','orders')
    or tg_op not in ('INSERT','UPDATE') then
    raise exception 'Unexpected legacy storefront guard target' using errcode = '55000';
  end if;
  if new.listing_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.listing_id is not distinct from old.listing_id then return new; end if;

  -- In the normal legacy order path, do not take a lock or add any evidence
  -- for Official, Live Room or other non-storefront rows. Even if a marked
  -- listing later loses its storefront shape, its owner never becomes legacy.
  select lane into stored_lane from soldkicks_ordinary_auction_review.storefront_lane_owners
    where listing_id = new.listing_id;
  if stored_lane = 'ordinary_storefront_sandbox' then
    raise exception 'This storefront settlement is owned by the ordinary Sandbox lane';
  end if;
  if stored_lane = 'legacy' then return new; end if;
  select * into current_listing from public.sneaker_listings where id = new.listing_id
    and listing_type = 'timed_auction' and storefront_starts_at is not null
    and not is_official and not is_dropship and not ordinary_buy_now
    and stream_id is null and listing_group_id is null for update;
  if not found then return new; end if;

  insert into soldkicks_ordinary_auction_review.storefront_lane_owners (listing_id, seller_id, lane)
    values (current_listing.id, current_listing.seller_id, 'legacy') on conflict (listing_id) do nothing;
  select lane into stored_lane from soldkicks_ordinary_auction_review.storefront_lane_owners
    where listing_id = new.listing_id;
  if stored_lane is distinct from 'legacy' then
    raise exception 'This storefront settlement is owned by the ordinary Sandbox lane';
  end if;
  return new;
end;
$fn$;

revoke all on function soldkicks_ordinary_auction_review.keep_storefront_lane_owner(),
  soldkicks_ordinary_auction_review.bind_ordinary_storefront_lane(uuid,uuid,boolean),
  soldkicks_ordinary_auction_review.guard_legacy_storefront_writer()
  from public, anon, authenticated, service_role;
commit;
