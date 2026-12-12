-- Dormant Sandbox review candidate. Apply only in an isolated fixture after
-- the ordinary auction consent/claims and storefront lane fence candidates.
-- No existing tables or application routines are replaced or granted access.
begin;

create table soldkicks_ordinary_auction_review.storefront_bid_projection (
  canonical_bid_id bigint primary key references public.bids(id) on delete restrict check (canonical_bid_id > 0),
  evidence_id uuid not null unique default gen_random_uuid(),
  lane text not null default 'ordinary_storefront' check (lane = 'ordinary_storefront'),
  listing_id uuid not null,
  bidder_id uuid not null,
  amount_cents integer not null check (amount_cents between 500 and 1000000),
  accepted_at timestamptz not null,
  foreign key (lane, listing_id) references soldkicks_ordinary_auction_review.scopes(lane, scope_id)
);
alter table soldkicks_ordinary_auction_review.storefront_bid_projection enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_bid_projection
  from public, anon, authenticated, service_role;

create function soldkicks_ordinary_auction_review.keep_storefront_bid_projection()
returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  raise exception 'Storefront bid projection cannot be changed' using errcode = '55000';
end;
$fn$;
create trigger preserve_storefront_bid_projection before update or delete
  on soldkicks_ordinary_auction_review.storefront_bid_projection for each row
  execute function soldkicks_ordinary_auction_review.keep_storefront_bid_projection();
create trigger preserve_storefront_bid_projection_table before truncate
  on soldkicks_ordinary_auction_review.storefront_bid_projection for each statement
  execute function soldkicks_ordinary_auction_review.keep_storefront_bid_projection();

-- The eventual ordinary canonical writer calls this in the accepted-bid
-- transaction, under the listing lock. The caller supplies the exact bigint
-- (lossless PostgreSQL bigint/decimal text, never a JavaScript Number), and
-- the database itself reads the accepted bid's canonical contents.
create function soldkicks_ordinary_auction_review.project_storefront_bid(
  p_listing uuid, p_canonical_bid bigint, p_bidder uuid, p_amount integer, p_livemode boolean
) returns uuid language plpgsql security invoker set search_path = '' as $fn$
declare
  listing public.sneaker_listings%rowtype;
  scope soldkicks_ordinary_auction_review.scopes%rowtype;
  bid public.bids%rowtype;
  projected soldkicks_ordinary_auction_review.storefront_bid_projection%rowtype;
begin
  if p_livemode is distinct from false or p_canonical_bid is null or p_canonical_bid <= 0
    or p_listing is null or p_bidder is null
    or p_amount is null or p_amount not between 500 and 1000000 then return null; end if;

  -- Same lock order as canonical storefront creation and settlement.
  select * into listing from public.sneaker_listings where id = p_listing for update;
  if not found or listing.listing_type is distinct from 'timed_auction' or listing.is_official is distinct from false
    or listing.is_dropship is distinct from false or listing.ordinary_buy_now is distinct from false
    or listing.stream_id is not null or listing.listing_group_id is not null
    or listing.seller_id = p_bidder then return null; end if;
  select s.* into scope from soldkicks_ordinary_auction_review.scopes s
    join soldkicks_ordinary_auction_review.storefront_lane_owners o
      on o.listing_id = s.listing_id and o.seller_id = s.seller_id and o.lane = 'ordinary_storefront_sandbox'
    where s.lane = 'ordinary_storefront' and s.scope_id = p_listing and s.listing_id = p_listing
      and s.seller_id = listing.seller_id and s.room_id is null and not s.livemode
      and s.opens_at = listing.storefront_starts_at and s.closes_at = listing.ends_at
    for update of s;
  if not found then return null; end if;

  select * into bid from public.bids where id = p_canonical_bid for share;
  if not found or bid.listing_id is distinct from p_listing or bid.bidder_id is distinct from p_bidder
    or bid.amount_cents is distinct from p_amount or bid.created_at is null or not isfinite(bid.created_at)
    or bid.created_at < scope.opens_at or bid.created_at >= scope.closes_at or bid.created_at > clock_timestamp()
    or exists (select 1 from public.storefront_preview_bid_consents where bid_id = p_canonical_bid)
    then return null; end if;

  insert into soldkicks_ordinary_auction_review.storefront_bid_projection
    (canonical_bid_id, listing_id, bidder_id, amount_cents, accepted_at)
    values (bid.id, bid.listing_id, bid.bidder_id, bid.amount_cents, bid.created_at)
    on conflict (canonical_bid_id) do nothing;
  select * into projected from soldkicks_ordinary_auction_review.storefront_bid_projection
    where canonical_bid_id = p_canonical_bid;
  if not found or projected.listing_id is distinct from bid.listing_id
    or projected.bidder_id is distinct from bid.bidder_id or projected.amount_cents is distinct from bid.amount_cents
    or projected.accepted_at is distinct from bid.created_at then return null; end if;
  return projected.evidence_id;
end;
$fn$;

-- Compare against the intact canonical row, including full time precision.
-- The TypeScript contract normalizes accepted timestamps to milliseconds;
-- that comparison never truncates the durable snapshot or substitutes an ID.
-- The optional future adapter reads under its already locked transaction.
create function soldkicks_ordinary_auction_review.resolve_storefront_bid_reference(
  p_listing uuid, p_evidence uuid, p_bidder uuid, p_amount integer, p_accepted_ms timestamptz
) returns text language sql volatile security invoker set search_path = '' as $fn$
  select b.id::text
  from soldkicks_ordinary_auction_review.storefront_bid_projection p
  join public.bids b on b.id = p.canonical_bid_id and b.listing_id = p.listing_id
    and b.bidder_id = p.bidder_id and b.amount_cents = p.amount_cents and b.created_at = p.accepted_at
  join soldkicks_ordinary_auction_review.storefront_lane_owners o
    on o.listing_id = p.listing_id and o.lane = 'ordinary_storefront_sandbox'
  join public.sneaker_listings l on l.id = p.listing_id and l.seller_id = o.seller_id
  where p.listing_id = p_listing and p.evidence_id = p_evidence and p.bidder_id = p_bidder
    and p.amount_cents = p_amount and date_trunc('milliseconds', p.accepted_at) = p_accepted_ms
    and not exists (select 1 from public.storefront_preview_bid_consents where bid_id = b.id)
  for share of b;
$fn$;

revoke all on function soldkicks_ordinary_auction_review.keep_storefront_bid_projection(),
  soldkicks_ordinary_auction_review.project_storefront_bid(uuid,bigint,uuid,integer,boolean),
  soldkicks_ordinary_auction_review.resolve_storefront_bid_reference(uuid,uuid,uuid,integer,timestamptz)
  from public, anon, authenticated, service_role;
commit;
