begin;
set local lock_timeout='5s';

-- Backstop the existing listing lock and eligibility check: no second open
-- authorization for the same buyer/item, even across rounds or payment modes.
create unique index live_bid_one_open_hold_per_buyer_item
  on public.live_bid_holds(listing_id,buyer_id) where released_at is null;

create or replace function public.list_releasable_live_bid_holds(p_mode boolean,p_listing uuid default null)
returns table(id uuid,stripe_intent_id text) language sql volatile set search_path='' as $$
  select h.id,h.stripe_intent_id from public.live_bid_holds h
  join public.sneaker_listings s on s.id=h.listing_id
  left join public.bids b on b.id=h.bid_id
  where (p_listing is null or h.listing_id=p_listing) and h.livemode=p_mode
    and h.released_at is null and h.stripe_intent_id is not null and (
    (h.bid_id is null and (
      h.expires_at<=clock_timestamp()
      or s.ends_at<=clock_timestamp()
      or s.status<>'active'
      or s.live_round_started_at is distinct from h.round_started_at
    ))
    or (h.bid_id is not null and (
      s.live_round_started_at is distinct from h.round_started_at
      or b.bidder_id is distinct from s.high_bidder_id
      or b.amount_cents is distinct from s.high_bid_cents
    )))
  order by (h.bid_id is not null) desc,h.expires_at limit 20;
$$;

-- A candidate seen while another transaction commits its winning bid is not
-- authority to cancel. Lock in the same order as bid acceptance and recheck.
create function public.claim_releasable_live_bid_hold(p_hold uuid,p_mode boolean)
returns boolean language plpgsql volatile set search_path='' as $$
declare h public.live_bid_holds; s public.sneaker_listings; b public.bids; item_id uuid;
begin
  select listing_id into item_id from public.live_bid_holds where id=p_hold and livemode=p_mode;
  if not found then return false; end if;
  select * into s from public.sneaker_listings where id=item_id for update;
  select * into h from public.live_bid_holds where id=p_hold and livemode=p_mode for update;
  if h.id is null or h.released_at is not null or h.stripe_intent_id is null then return false; end if;
  if h.bid_id is null then
    if not coalesce(h.expires_at<=clock_timestamp() or s.ends_at<=clock_timestamp()
      or s.status<>'active' or s.live_round_started_at is distinct from h.round_started_at,false) then return false; end if;
    -- A future bid commit can never accept the intent after we ask Stripe to cancel.
    update public.live_bid_holds set expires_at=least(expires_at,clock_timestamp()) where id=h.id;
    return true;
  end if;
  select * into b from public.bids where id=h.bid_id;
  return s.live_round_started_at is distinct from h.round_started_at
    or b.bidder_id is distinct from s.high_bidder_id or b.amount_cents is distinct from s.high_bid_cents;
end $$;
revoke execute on function public.claim_releasable_live_bid_hold(uuid,boolean) from public,anon,authenticated;
grant execute on function public.claim_releasable_live_bid_hold(uuid,boolean) to service_role;

commit;
