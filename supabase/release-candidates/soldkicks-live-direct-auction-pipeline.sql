-- Dormant adapter read. Requires the private due-round and writer candidates
-- plus existing Live Rooms data; never use this to authorize the legacy bid writer.
begin;
create function public.soldkicks_auction_read_exact_room_round(p_room uuid,p_round uuid)
returns jsonb language sql volatile security definer set search_path='' as $read$
  select jsonb_build_object('roomId',r.room_id,'roundId',r.round_id,'listingId',r.listing_id,
    'sellerId',r.seller_id,'sellerAccount',r.seller_account,'state',r.state,
    'openedAt',r.opened_at,'closesAt',r.closes_at,'serverNow',clock_timestamp(),
    'nextCents',coalesce(b.high+r.increment_cents,r.opening_cents))
  from soldkicks_auction_direct.due_rounds r
  join public.live_streams room on room.id=r.room_id and room.seller_id=r.seller_id
    and room.status='live' and room.pinned_listing_id=r.listing_id
  join public.sneaker_listings listing on listing.id=r.listing_id and listing.seller_id=r.seller_id
    and listing.listing_type='live_auction' and listing.is_official is false
    and listing.is_dropship is false
  cross join lateral (
    select max(x.amount_cents) as high from soldkicks_auction_direct.accepted_bids x where x.round_id=r.round_id
  ) b
  where r.room_id=p_room and r.round_id=p_round and r.state in ('open','claimed') and listing.status='active'
$read$;
revoke all on function public.soldkicks_auction_read_exact_room_round(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_exact_room_round(uuid,uuid) to service_role;

-- Recheck the exact live room, pinned listing and round atomically when
-- claiming. The authoritative due-round routine still locks and checks DB time.
create function public.soldkicks_auction_acquire_mapped_round(p_room uuid,p_round uuid)
returns jsonb language plpgsql security definer set search_path='' as $acquire$
begin
  perform 1
  from soldkicks_auction_direct.due_rounds r
  join public.live_streams room on room.id=r.room_id and room.seller_id=r.seller_id
    and room.status='live' and room.pinned_listing_id=r.listing_id
  join public.sneaker_listings listing on listing.id=r.listing_id and listing.seller_id=r.seller_id
    and listing.listing_type='live_auction' and listing.is_official is false
    and listing.is_dropship is false and listing.status='active'
  where r.room_id=p_room and r.round_id=p_round and r.state in ('open','claimed')
  for share of room,listing;
  if not found then return jsonb_build_object('outcome','unavailable'); end if;
  return public.soldkicks_auction_acquire_due_round(p_round);
end;
$acquire$;
revoke all on function public.soldkicks_auction_acquire_mapped_round(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_acquire_mapped_round(uuid,uuid) to service_role;

-- An exact accepted request may be looked up after the high bid or round
-- changes. This read is private to the verified actor and same round locator.
create function public.soldkicks_auction_read_bid_retry(p_room uuid,p_round uuid,p_buyer uuid,p_bid uuid)
returns jsonb language sql stable security definer set search_path='' as $read$
  select jsonb_build_object('bidId',b.bid_id,'amountCents',b.amount_cents)
  from soldkicks_auction_direct.accepted_bids b
  join soldkicks_auction_direct.due_rounds r on r.round_id=b.round_id and r.room_id=p_room
  where b.round_id=p_round and b.buyer_id=p_buyer and b.bid_id=p_bid
$read$;
revoke all on function public.soldkicks_auction_read_bid_retry(uuid,uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_bid_retry(uuid,uuid,uuid,uuid) to service_role;

-- The runner's claim and the bid writer's seller-scoped card data are checked
-- against one another in the store. No change to existing settlement RPCs.
create function public.soldkicks_auction_read_exact_claim(p_round uuid,p_claim uuid)
returns jsonb language sql stable security definer set search_path='' as $read$
  select jsonb_build_object('roundId',c.round_id,'claimKey',c.claim_key,
    'bidId',c.bid_id,'consentId',c.consent_id,'buyerId',c.buyer_id,'sellerId',c.seller_id,
    'sellerAccount',c.seller_account,'customerId',a.stripe_customer,'paymentMethodId',a.stripe_method,
    'amountCents',c.amount_cents,'feeCents',c.fee_cents,'intentId',c.stripe_intent,'state',c.state)
  from soldkicks_auction_direct.claims c
  -- A signed delivery may be replayed after the exact room slot was closed.
  -- Worker discovery/acquisition still excludes terminal states.
  join soldkicks_auction_direct.due_rounds r on r.round_id=c.round_id
    and r.state in ('claimed','paid_terminal','zero_capture_terminal')
    and r.seller_id=c.seller_id and r.seller_account=c.seller_account
  join soldkicks_auction_direct.accepted_bids b on b.round_id=c.round_id
    and b.bid_id=c.bid_id and b.buyer_id=c.buyer_id and b.consent_id=c.consent_id and b.amount_cents=c.amount_cents
  join soldkicks_auction_direct.entry_evidence e on e.round_id=b.round_id
    and e.buyer_id=b.buyer_id and e.consent_id=b.consent_id and e.seller_account=c.seller_account
  join soldkicks_auction_direct.entry_attempts a on a.round_id=e.round_id
    and a.buyer_id=e.buyer_id and a.consent_id=e.consent_id and a.seller_account=e.seller_account
  where c.round_id=p_round and c.claim_key=p_claim
$read$;
revoke all on function public.soldkicks_auction_read_exact_claim(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_exact_claim(uuid,uuid) to service_role;
commit;
