-- Dormant, private, Sandbox-only predecessor to an ordinary Live Room award
-- projection. No grants, runtime, payment attempts, or legacy auction changes.
begin;

create table soldkicks_ordinary_auction_review.live_room_shipping_pins (
  pin_id uuid primary key default gen_random_uuid(),
  lane text not null default 'ordinary_live_room' check (lane = 'ordinary_live_room'),
  scope_id uuid not null,
  buyer_id uuid not null,
  ship_to jsonb not null,
  pinned_at timestamptz not null default clock_timestamp() check (isfinite(pinned_at)),
  foreign key (lane, scope_id) references soldkicks_ordinary_auction_review.scopes(lane, scope_id),
  unique (scope_id, buyer_id),
  check (coalesce((
    jsonb_typeof(ship_to)='object' and octet_length(ship_to::text)<=4096
    and ship_to - 'name' - 'address' = '{}'::jsonb
    and jsonb_typeof(ship_to->'name')='string'
    and char_length(btrim(ship_to->>'name')) between 1 and 90
    and jsonb_typeof(ship_to->'address')='object'
    and (ship_to->'address') - 'line1' - 'line2' - 'city' - 'state' - 'postal_code' - 'country' = '{}'::jsonb
    and jsonb_typeof(ship_to#>'{address,line1}')='string'
    and char_length(btrim(ship_to#>>'{address,line1}')) between 1 and 160
    and (ship_to#>'{address,line2}' is null or
      (jsonb_typeof(ship_to#>'{address,line2}')='string' and char_length(ship_to#>>'{address,line2}')<=160))
    and jsonb_typeof(ship_to#>'{address,city}')='string'
    and char_length(btrim(ship_to#>>'{address,city}')) between 1 and 100
    and ship_to#>>'{address,country}'='US'
    and ship_to#>>'{address,state}' in (
      'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
      'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NC','ND','OH','OK','OR','PA','RI','SC','SD',
      'TN','TX','UT','VT','VA','WA','WV','WI','WY')
    and jsonb_typeof(ship_to#>'{address,postal_code}')='string'
    and ship_to#>>'{address,postal_code}' ~ '^[0-9]{5}(-[0-9]{4})?$'
    and ship_to#>>'{address,postal_code}' !~ '^(005[0-9]{2}|1[0-4][0-9]{3}|06390)(-[0-9]{4})?$'
  ),false))
);
alter table soldkicks_ordinary_auction_review.live_room_shipping_pins enable row level security;
revoke all on soldkicks_ordinary_auction_review.live_room_shipping_pins
  from public, anon, authenticated, service_role;
create trigger retain_live_room_shipping before update or delete
  on soldkicks_ordinary_auction_review.live_room_shipping_pins for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger retain_live_room_shipping_table before truncate
  on soldkicks_ordinary_auction_review.live_room_shipping_pins for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();

-- A trusted Sandbox writer must derive actor/room, run ordinaryBetaShipTo,
-- and verify the seller with Stripe before entering this private routine.
-- Buyer may retry the same normalized address but may not swap the pin.
create function soldkicks_ordinary_auction_review.pin_live_room_shipping(
  p_room uuid, p_scope uuid, p_buyer uuid, p_ship_to jsonb
) returns uuid language plpgsql security invoker set search_path='' as $fn$
declare
  s soldkicks_ordinary_auction_review.scopes%rowtype;
  pin soldkicks_ordinary_auction_review.live_room_shipping_pins%rowtype;
begin
  select * into s from soldkicks_ordinary_auction_review.scopes
    where lane='ordinary_live_room' and scope_id=p_scope and room_id=p_room and not livemode for update;
  if not found or p_buyer is null or p_buyer=s.seller_id or clock_timestamp()>=s.closes_at
    or exists(select 1 from soldkicks_ordinary_auction_review.claims where lane=s.lane and scope_id=s.scope_id)
    then return null; end if;
  perform 1 from public.ordinary_buy_now_sellers seller
    where seller.user_id=s.seller_id and seller.stripe_account_id=s.seller_account
      and seller.ready and not seller.livemode and seller.terms_version='2026-12-12-direct-v1'
      and seller.stripe_account_id not in ('acct_1UhOA1LgC2aFSiLC','acct_1UhWcfL3kS8Xmdg8') for share;
  if not found then return null; end if;
  select * into pin from soldkicks_ordinary_auction_review.live_room_shipping_pins
    where scope_id=s.scope_id and buyer_id=p_buyer;
  if found then return case when pin.ship_to=p_ship_to then pin.pin_id else null end; end if;
  insert into soldkicks_ordinary_auction_review.live_room_shipping_pins(scope_id,buyer_id,ship_to)
    values(s.scope_id,p_buyer,p_ship_to) returning * into pin;
  return pin.pin_id;
end;
$fn$;

-- Resolve only the exact private claim/consent/pin tuple under the same scope
-- lock as holds. Does not prove canonical award, reserve a provider attempt,
-- or replace the close/bid writer. There is intentionally no API caller.
create function soldkicks_ordinary_auction_review.resolve_live_room_claim_shipping(
  p_room uuid, p_scope uuid, p_claim uuid
) returns jsonb language plpgsql security invoker set search_path='' as $fn$
declare
  s soldkicks_ordinary_auction_review.scopes%rowtype;
  c soldkicks_ordinary_auction_review.claims%rowtype;
  b soldkicks_ordinary_auction_review.consents%rowtype;
  pin soldkicks_ordinary_auction_review.live_room_shipping_pins%rowtype;
begin
  select * into s from soldkicks_ordinary_auction_review.scopes
    where lane='ordinary_live_room' and scope_id=p_scope and room_id=p_room and not livemode for update;
  if not found or clock_timestamp()<s.closes_at then return null; end if;
  select * into c from soldkicks_ordinary_auction_review.claims
    where lane=s.lane and scope_id=s.scope_id and claim_id=p_claim
      and finalized_at>=s.closes_at and finalized_at<=clock_timestamp();
  if not found or exists(select 1 from soldkicks_ordinary_auction_review.winner_holds where claim_id=p_claim)
    then return null; end if;
  perform 1 from public.ordinary_buy_now_sellers seller
    where seller.user_id=s.seller_id and seller.stripe_account_id=s.seller_account
      and seller.ready and not seller.livemode and seller.terms_version='2026-12-12-direct-v1'
      and seller.stripe_account_id not in ('acct_1UhOA1LgC2aFSiLC','acct_1UhWcfL3kS8Xmdg8') for share;
  if not found then return null; end if;
  select * into b from soldkicks_ordinary_auction_review.consents
    where lane=s.lane and scope_id=s.scope_id and bid_id=c.winning_bid_id
      and buyer_id<>s.seller_id and accepted_at>=s.opens_at and accepted_at<s.closes_at;
  if not found then return null; end if;
  select * into pin from soldkicks_ordinary_auction_review.live_room_shipping_pins
    where pin_id=b.shipping_pin and scope_id=s.scope_id and buyer_id=b.buyer_id and pinned_at<=b.accepted_at;
  if not found then return null; end if;
  return jsonb_build_object('state','candidate_only','roomId',s.room_id,'roundId',s.scope_id,
    'claimId',c.claim_id,'winningBidId',c.winning_bid_id,'sellerId',s.seller_id,'sellerAccount',s.seller_account,
    'buyerId',b.buyer_id,'amountCents',b.amount_cents,'feeCents',b.fee_cents,'shipping',pin.ship_to,'livemode',false);
end;
$fn$;

revoke all on function soldkicks_ordinary_auction_review.pin_live_room_shipping(uuid,uuid,uuid,jsonb),
  soldkicks_ordinary_auction_review.resolve_live_room_claim_shipping(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;
commit;
