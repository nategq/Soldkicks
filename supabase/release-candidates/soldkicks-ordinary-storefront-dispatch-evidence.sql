-- Dormant, payment-disconnected Sandbox release candidate. Requires the
-- ordinary storefront fence, projection, claim and reservation candidates.
-- Nothing here grants execution, contacts a provider, or authorizes dispatch.
begin;

create table soldkicks_ordinary_auction_review.storefront_dispatch_evidence (
  claim_id uuid primary key references soldkicks_ordinary_auction_review.winner_attempts(claim_id),
  canonical_bid_id bigint not null references public.bids(id) on delete restrict,
  evidence_id uuid not null unique default gen_random_uuid(),
  prepared_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_auction_review.storefront_dispatch_evidence enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_dispatch_evidence
  from public, anon, authenticated, service_role;

-- Use the existing append-only evidence guard; no expiry creates a new row.
create trigger keep_storefront_dispatch_evidence before update or delete
  on soldkicks_ordinary_auction_review.storefront_dispatch_evidence for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger keep_storefront_dispatch_evidence_table before truncate
  on soldkicks_ordinary_auction_review.storefront_dispatch_evidence for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();

-- Inputs are from a locked ordinary storefront worker, never a customer.
-- Return is an opaque bookkeeping receipt only, not a lease, a provider
-- idempotency key, buyer payment authorization, or a shipment/payout approval.
create function soldkicks_ordinary_auction_review.prepare_storefront_dispatch_evidence(
  p_listing uuid, p_claim uuid, p_external_hold_reason text
) returns uuid language plpgsql security invoker set search_path = '' as $fn$
declare
  listing public.sneaker_listings%rowtype;
  scope soldkicks_ordinary_auction_review.scopes%rowtype;
  claim soldkicks_ordinary_auction_review.claims%rowtype;
  consent soldkicks_ordinary_auction_review.consents%rowtype;
  attempt soldkicks_ordinary_auction_review.winner_attempts%rowtype;
  evidence soldkicks_ordinary_auction_review.storefront_dispatch_evidence%rowtype;
  canonical_id bigint;
  observed_at timestamptz;
begin
  if p_listing is null or p_claim is null or p_external_hold_reason is not null then return null; end if;

  -- Same canonical listing -> private scope lock order used by the adapter.
  select * into listing from public.sneaker_listings where id = p_listing for update;
  if not found or listing.listing_type is distinct from 'timed_auction' or listing.status is distinct from 'active'
    or listing.moderated_at is not null or listing.is_official is distinct from false
    or listing.is_dropship is distinct from false or listing.ordinary_buy_now is distinct from false
    or listing.stream_id is not null or listing.listing_group_id is not null
    or listing.storefront_starts_at is null or listing.ends_at is null
    or listing.high_bidder_id is null or listing.high_bid_cents is null then return null; end if;

  select s.* into scope from soldkicks_ordinary_auction_review.scopes s
    join soldkicks_ordinary_auction_review.storefront_lane_owners o
      on o.listing_id = s.listing_id and o.seller_id = s.seller_id and o.lane = 'ordinary_storefront_sandbox'
    where s.lane = 'ordinary_storefront' and s.scope_id = p_listing and s.listing_id = p_listing
      and s.seller_id = listing.seller_id and s.room_id is null and not s.livemode
      and s.opens_at = listing.storefront_starts_at and s.closes_at = listing.ends_at
    for update of s;
  if not found then return null; end if;
  observed_at := clock_timestamp();
  if scope.closes_at > observed_at
    or exists (select 1 from public.sneaker_listings where storefront_relisted_from = p_listing)
    or exists (select 1 from public.orders where listing_id = p_listing)
    or exists (select 1 from public.storefront_preview_settlements where listing_id = p_listing)
    or exists (select 1 from soldkicks_ordinary_auction_review.winner_holds where claim_id = p_claim)
    then return null; end if;

  select * into claim from soldkicks_ordinary_auction_review.claims
    where lane = scope.lane and scope_id = scope.scope_id and claim_id = p_claim;
  if not found or claim.finalized_at < scope.closes_at or claim.finalized_at > observed_at
    then return null; end if;

  select * into attempt from soldkicks_ordinary_auction_review.winner_attempts where claim_id = p_claim;
  if not found or attempt.retry_until <= observed_at
    or attempt.reservation_key is distinct from 'sk-ordinary-auction-reservation-v1:ordinary_storefront:' || p_listing::text
    then return null; end if;

  select * into consent from soldkicks_ordinary_auction_review.consents
    where lane = scope.lane and scope_id = scope.scope_id and bid_id = claim.winning_bid_id;
  if not found or consent.buyer_id is distinct from listing.high_bidder_id
    or consent.amount_cents is distinct from listing.high_bid_cents then return null; end if;
  select b.id into canonical_id from public.bids b where b.listing_id = p_listing
    and b.bidder_id = listing.high_bidder_id and b.amount_cents = listing.high_bid_cents
    order by b.id desc limit 1;
  if not found or soldkicks_ordinary_auction_review.resolve_storefront_bid_reference(
    p_listing,claim.winning_bid_id,consent.buyer_id,consent.amount_cents,consent.accepted_at
  ) is distinct from canonical_id::text then return null; end if;

  insert into soldkicks_ordinary_auction_review.storefront_dispatch_evidence (claim_id,canonical_bid_id)
    values (p_claim,canonical_id) on conflict (claim_id) do nothing;
  select * into evidence from soldkicks_ordinary_auction_review.storefront_dispatch_evidence where claim_id = p_claim;
  if not found or evidence.canonical_bid_id is distinct from canonical_id then return null; end if;
  return evidence.evidence_id;
end;
$fn$;

revoke all on function soldkicks_ordinary_auction_review.prepare_storefront_dispatch_evidence(uuid,uuid,text)
  from public, anon, authenticated, service_role;
commit;
