-- Dormant Sandbox release candidate, not a migration. Apply only to an isolated test database.
-- Store accepted-bid / final-award evidence only. No Stripe objects, payment calls,
-- triggers on existing auctions, public RPCs or live activation.
begin;
create schema soldkicks_ordinary_auction_review;
revoke all on schema soldkicks_ordinary_auction_review from public, anon, authenticated, service_role;

create table soldkicks_ordinary_auction_review.scopes (
  lane text not null check (lane in ('ordinary_storefront','ordinary_live_room')),
  scope_id uuid not null,
  listing_id uuid not null,
  room_id uuid,
  seller_id uuid not null,
  seller_account text not null check (seller_account ~ '^acct_[A-Za-z0-9]{4,120}$'),
  opens_at timestamptz not null,
  closes_at timestamptz not null check (closes_at > opens_at),
  livemode boolean not null default false check (not livemode),
  check (
    (lane = 'ordinary_storefront' and scope_id = listing_id and room_id is null)
    or (lane = 'ordinary_live_room' and room_id is not null)
  ),
  primary key (lane, scope_id)
);

create table soldkicks_ordinary_auction_review.consents (
  lane text not null,
  scope_id uuid not null,
  bid_id uuid not null,
  buyer_id uuid not null,
  amount_cents integer not null check (amount_cents between 500 and 1000000),
  fee_cents integer generated always as ((amount_cents * 7 + 50) / 100) stored,
  accepted_at timestamptz not null,
  terms_version text not null check (terms_version = '2026-12-12-direct-v1'),
  -- An immutable private reference to the screened ship-to record. Do not
  -- duplicate address data or substitute a mutable profile address.
  shipping_pin uuid not null,
  primary key (lane, scope_id, bid_id),
  foreign key (lane, scope_id)
    references soldkicks_ordinary_auction_review.scopes(lane, scope_id)
);

create table soldkicks_ordinary_auction_review.claims (
  lane text not null,
  scope_id uuid not null,
  winning_bid_id uuid not null,
  claim_id uuid not null unique default gen_random_uuid(),
  finalized_at timestamptz not null,
  primary key (lane, scope_id),
  foreign key (lane, scope_id, winning_bid_id)
    references soldkicks_ordinary_auction_review.consents(lane, scope_id, bid_id)
);

alter table soldkicks_ordinary_auction_review.scopes enable row level security;
alter table soldkicks_ordinary_auction_review.consents enable row level security;
alter table soldkicks_ordinary_auction_review.claims enable row level security;
revoke all on all tables in schema soldkicks_ordinary_auction_review
  from public, anon, authenticated, service_role;

-- These invoker routines have no grants. A future Sandbox adapter must first
-- freeze scope, resolve the shipping pin, and source the bid/award from the
-- canonical locked writer, not take this input from a browser. A consent
-- record is not itself a bid, consent to a different charge, or payment authority.
create function soldkicks_ordinary_auction_review.record_consent(
  p_lane text, p_scope uuid, p_bid uuid, p_buyer uuid, p_amount integer,
  p_accepted_at timestamptz, p_terms text, p_shipping_pin uuid
) returns boolean language plpgsql security invoker set search_path = '' as $fn$
declare
  scope soldkicks_ordinary_auction_review.scopes%rowtype;
  consent soldkicks_ordinary_auction_review.consents%rowtype;
begin
  select * into scope from soldkicks_ordinary_auction_review.scopes
    where lane = p_lane and scope_id = p_scope for update;
  if not found or p_bid is null or p_buyer is null or p_buyer = scope.seller_id
    or p_amount is null or p_amount not between 500 and 1000000
    or p_terms is distinct from '2026-12-12-direct-v1'
    or p_shipping_pin is null or p_accepted_at is null
    or p_accepted_at < scope.opens_at or p_accepted_at >= scope.closes_at
    or p_accepted_at > clock_timestamp() then return false; end if;

  select * into consent from soldkicks_ordinary_auction_review.consents
    where lane = p_lane and scope_id = p_scope and bid_id = p_bid;
  if found then
    return consent.buyer_id = p_buyer and consent.amount_cents = p_amount
      and consent.accepted_at = p_accepted_at and consent.terms_version = p_terms
      and consent.shipping_pin = p_shipping_pin;
  end if;
  if exists (select 1 from soldkicks_ordinary_auction_review.claims
    where lane = p_lane and scope_id = p_scope) then return false; end if;

  insert into soldkicks_ordinary_auction_review.consents
    (lane, scope_id, bid_id, buyer_id, amount_cents, accepted_at, terms_version, shipping_pin)
    values (p_lane, p_scope, p_bid, p_buyer, p_amount, p_accepted_at, p_terms, p_shipping_pin);
  return true;
end;
$fn$;

-- Pass only the finalized canonical award; do not re-elect from a potentially
-- partial consent ledger or alter the existing winner/tiebreak rules. The
-- future adapter must lock/recheck the authoritative state and hold in the
-- same transaction, then compare the pinned shipping record before settlement.
create function soldkicks_ordinary_auction_review.claim_winner(
  p_lane text, p_scope uuid, p_listing uuid, p_room uuid, p_seller uuid,
  p_seller_account text, p_bid uuid, p_buyer uuid, p_amount integer,
  p_shipping_pin uuid, p_finalized_at timestamptz, p_hold_reason text
) returns uuid language plpgsql security invoker set search_path = '' as $fn$
declare
  scope soldkicks_ordinary_auction_review.scopes%rowtype;
  consent soldkicks_ordinary_auction_review.consents%rowtype;
  claim soldkicks_ordinary_auction_review.claims%rowtype;
begin
  select * into scope from soldkicks_ordinary_auction_review.scopes
    where lane = p_lane and scope_id = p_scope for update;
  if not found or p_hold_reason is not null or p_finalized_at is null
    or p_finalized_at < scope.closes_at or p_finalized_at > clock_timestamp()
    or p_listing is distinct from scope.listing_id or p_room is distinct from scope.room_id
    or p_seller is distinct from scope.seller_id
    or p_seller_account is distinct from scope.seller_account then return null; end if;

  select * into consent from soldkicks_ordinary_auction_review.consents
    where lane = p_lane and scope_id = p_scope and bid_id = p_bid;
  if not found or consent.buyer_id is distinct from p_buyer
    or consent.amount_cents is distinct from p_amount
    or consent.shipping_pin is distinct from p_shipping_pin then return null; end if;

  select * into claim from soldkicks_ordinary_auction_review.claims
    where lane = p_lane and scope_id = p_scope;
  if found then
    return case when claim.winning_bid_id = p_bid and claim.finalized_at = p_finalized_at
      then claim.claim_id else null end;
  end if;

  insert into soldkicks_ordinary_auction_review.claims (lane, scope_id, winning_bid_id, finalized_at)
    values (p_lane, p_scope, p_bid, p_finalized_at) returning * into claim;
  return claim.claim_id;
end;
$fn$;

revoke all on all functions in schema soldkicks_ordinary_auction_review
  from public, anon, authenticated, service_role;
commit;
