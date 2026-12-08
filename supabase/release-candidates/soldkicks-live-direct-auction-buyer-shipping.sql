-- DORMANT additive candidate. Requires host preparation, buyer setup consent,
-- public order handoff and stock gate. Do not run on Production or Sandbox.
begin;
create table soldkicks_auction_direct.buyer_shipping_evidence (
  round_id uuid not null,
  room_id uuid not null,
  buyer_id uuid not null,
  account_id text not null,
  consent_id uuid not null unique references soldkicks_auction_direct.buyer_setup_consent(consent_id),
  shipping jsonb not null,
  accepted_at timestamptz not null default clock_timestamp(),
  primary key(round_id,buyer_id),
  foreign key(round_id,buyer_id) references soldkicks_auction_direct.buyer_setup_consent(round_id,buyer_id)
);
alter table soldkicks_auction_direct.buyer_shipping_evidence enable row level security;
revoke all on soldkicks_auction_direct.buyer_shipping_evidence from public,anon,authenticated,service_role;

-- Authenticated buyer explicitly supplies a US address and approves its use for
-- this exact round. Server derives the viewer and exact current consent.
-- Never pass the actor ID or selected provider consent from request JSON.
create function public.soldkicks_auction_save_buyer_shipping(
 p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid,p_address jsonb
) returns boolean language plpgsql security definer set search_path='' as $save$
declare p soldkicks_auction_direct.host_preparations; c soldkicks_auction_direct.buyer_setup_consent;
begin
 if p_buyer is null or p_consent is null or pg_column_size(p_address)>4096
   or not soldkicks_auction_direct.order_address_ok(p_address)
   or p_address->'address'->>'state' not in (
     'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO',
     'MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC')
   then return false; end if;
 select * into p from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
 if not found or p.state<>'preparing' or p.prepare_until<=clock_timestamp() or p_buyer not in (p.buyer_a,p.buyer_b) then return false; end if;
 select * into c from soldkicks_auction_direct.buyer_setup_consent
   where round_id=p_round and room_id=p_room and buyer_id=p_buyer and account_id=p.seller_account and consent_id=p_consent
     and state='ready' and verified_at is not null for update;
 if not found then return false; end if;
 insert into soldkicks_auction_direct.buyer_shipping_evidence(round_id,room_id,buyer_id,account_id,consent_id,shipping)
   values(p_round,p_room,p_buyer,c.account_id,c.consent_id,p_address)
   on conflict(round_id,buyer_id) do update set shipping=excluded.shipping,accepted_at=clock_timestamp()
     where buyer_shipping_evidence.consent_id=excluded.consent_id and buyer_shipping_evidence.account_id=excluded.account_id
       and buyer_shipping_evidence.room_id=excluded.room_id;
 return found;
end;
$save$;

-- Exposes only a boolean, not an address. Host start must require it for both
-- exact invited buyers; buyer status may ask only about its own scoped consent.
create function public.soldkicks_auction_has_buyer_shipping(p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid)
returns boolean language sql stable security definer set search_path='' as $has$
 select exists(select 1 from soldkicks_auction_direct.buyer_shipping_evidence s
   join soldkicks_auction_direct.buyer_setup_consent c using(round_id,room_id,buyer_id,account_id,consent_id)
   join soldkicks_auction_direct.host_preparations h on h.round_id=s.round_id and h.room_id=s.room_id and h.seller_account=s.account_id
   where s.room_id=p_room and s.round_id=p_round and s.buyer_id=p_buyer and s.consent_id=p_consent
     and c.state='ready' and c.verified_at<=s.accepted_at and p_buyer in (h.buyer_a,h.buyer_b)
     and (h.state='published' or (h.state='preparing' and h.prepare_until>statement_timestamp()))
     and soldkicks_auction_direct.order_address_ok(s.shipping))
$has$;

-- Independent guard on the private canonical round only. Match both signed
-- card consents and both shipping confirmations before the host can start.
create function soldkicks_auction_direct.assert_round_shipping_ready()
returns trigger language plpgsql security definer set search_path='' as $host$
declare prep soldkicks_auction_direct.host_preparations; n integer;
begin
 if new.state<>'open' then raise exception 'Direct auction must start open'; end if;
 select * into prep from soldkicks_auction_direct.host_preparations where round_id=new.round_id and room_id=new.room_id
   and listing_id=new.listing_id and seller_id=new.seller_id and seller_account=new.seller_account for share;
 if not found or prep.state<>'preparing' or new.opened_at>=prep.prepare_until
   then raise exception 'Direct auction preparation unavailable'; end if;
 select count(*) into n from soldkicks_auction_direct.buyer_shipping_evidence a
   join soldkicks_auction_direct.buyer_setup_consent c using(round_id,room_id,buyer_id,account_id,consent_id)
   where a.round_id=new.round_id and a.room_id=new.room_id and a.account_id=new.seller_account
     and a.buyer_id in (prep.buyer_a,prep.buyer_b) and c.state='ready'
     and c.verified_at<=a.accepted_at and a.accepted_at<=new.opened_at
     and soldkicks_auction_direct.order_address_ok(a.shipping);
 if n<>2 then raise exception 'Both buyers must confirm shipping before starting'; end if;
 return new;
end;
$host$;
revoke all on function soldkicks_auction_direct.assert_round_shipping_ready() from public,anon,authenticated,service_role;
create trigger soldkicks_direct_auction_round_shipping_guard before insert on soldkicks_auction_direct.due_rounds
  for each row execute function soldkicks_auction_direct.assert_round_shipping_ready();

-- Retain the old helper internally for its CAS + exact-id checks, but remove
-- the public service caller's ability to construct a shipping snapshot.
revoke all on function public.soldkicks_auction_seal_winner_shipping(uuid,uuid,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
revoke all on function public.soldkicks_auction_save_buyer_shipping(uuid,uuid,uuid,uuid,jsonb),
  public.soldkicks_auction_has_buyer_shipping(uuid,uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_save_buyer_shipping(uuid,uuid,uuid,uuid,jsonb),
  public.soldkicks_auction_has_buyer_shipping(uuid,uuid,uuid,uuid) to service_role;

create or replace function public.soldkicks_auction_reserve_provider_lane(
  p_round uuid,p_claim uuid,p_lane text,p_key text,p_intent text
) returns boolean language plpgsql security definer set search_path='' as $gate$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  c soldkicks_auction_direct.claims%rowtype;
  s soldkicks_auction_direct.winner_stock_reservations%rowtype;
  trusted_address jsonb;
begin
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round and state='claimed';
  if not found then return false; end if;
  -- Require the exact active pin when first reserving. Later retries do not
  -- depend on the host keeping the old pin or broadcast open.
  select * into s from soldkicks_auction_direct.winner_stock_reservations where listing_id=r.listing_id;
  if not found then
    perform 1 from public.live_streams room
      where room.id=r.room_id and room.seller_id=r.seller_id and room.status='live'
        and room.pinned_listing_id=r.listing_id for share;
    if not found then return false; end if;
  end if;
  perform 1 from public.sneaker_listings item
    where item.id=r.listing_id and item.seller_id=r.seller_id and item.status='active'
      and item.moderated_at is null and item.live_moderated_at is null
      and item.listing_type='live_auction' and item.is_official is false and item.is_dropship is false
    for update;
  if not found then return false; end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or row(c.claim_key,c.seller_id,c.seller_account) is distinct from row(p_claim,r.seller_id,r.seller_account)
    or exists(select 1 from public.orders o where o.listing_id=r.listing_id
      and (o.stripe_session_id is not null or o.stripe_payment_intent_id is not null
        or o.status is null or o.status not in ('expired','failed','cancelled')))
    or exists(select 1 from public.live_bid_holds h where h.listing_id=r.listing_id and h.released_at is null)
    then return false; end if;
  select * into s from soldkicks_auction_direct.winner_stock_reservations where listing_id=r.listing_id;
  if found then
    if row(s.room_id,s.round_id,s.claim_key) is distinct from row(r.room_id,r.round_id,p_claim)
      then return false; end if;
  elsif p_lane is distinct from 'create' or c.stripe_intent is not null
    or exists(select 1 from soldkicks_auction_direct.provider_attempts where round_id=p_round)
    then return false;
  end if;
  -- The claim's own buyer, exact consent and published room choose the
  -- immutable address. A picker/worker cannot supply an alternate address.
  select source.shipping into trusted_address from soldkicks_auction_direct.buyer_shipping_evidence source
    join soldkicks_auction_direct.buyer_setup_consent agreed using(round_id,room_id,buyer_id,account_id,consent_id)
    join soldkicks_auction_direct.host_preparations prep on prep.round_id=source.round_id and prep.room_id=source.room_id
      and prep.seller_account=source.account_id and prep.seller_id=c.seller_id and prep.listing_id=r.listing_id and prep.state='published'
    where source.round_id=c.round_id and source.room_id=r.room_id and source.buyer_id=c.buyer_id
      and source.account_id=c.seller_account and source.consent_id=c.consent_id and agreed.state='ready'
      and agreed.verified_at<=source.accepted_at and source.accepted_at<=r.opened_at
      and source.buyer_id in (prep.buyer_a,prep.buyer_b);
  if not found or not soldkicks_auction_direct.order_address_ok(trusted_address) then return false; end if;
  if not public.soldkicks_auction_seal_winner_shipping(p_round,p_claim,c.buyer_id,c.consent_id,trusted_address)
    then return false; end if;
  if not soldkicks_auction_direct.soldkicks_auction_reserve_provider_lane(p_round,p_claim,p_lane,p_key,p_intent)
    then return false; end if;
  insert into soldkicks_auction_direct.winner_stock_reservations values(r.listing_id,r.room_id,p_round,p_claim)
    on conflict(listing_id) do nothing;
  return true;
end;
$gate$;
revoke all on function public.soldkicks_auction_reserve_provider_lane(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_reserve_provider_lane(uuid,uuid,text,text,text) to service_role;

commit;
