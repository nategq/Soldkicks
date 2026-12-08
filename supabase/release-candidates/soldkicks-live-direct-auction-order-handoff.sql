-- DORMANT. Requires audited production claims, a pre-charge shipping snapshot,
-- and a listing fence shared with legacy checkout before any route can use this.
-- The only terminal input is the private verified paid handoff. No legacy writer,
-- receipt route, notification send, or restart is enabled by this candidate.
begin;
create table soldkicks_auction_direct.order_shipping_snapshot(
  round_id uuid primary key references soldkicks_auction_direct.claims(round_id),
  claim_key uuid not null unique,bid_id uuid not null,buyer_id uuid not null,
  consent_id uuid not null, shipping jsonb not null,sealed_at timestamptz not null default clock_timestamp()
);
create table soldkicks_auction_direct.canonical_orders(
  round_id uuid primary key references soldkicks_auction_direct.terminal_handoffs(round_id),
  order_id uuid not null unique references public.orders(id),
  intent_id text not null unique
);
create table soldkicks_auction_direct.order_notice_handoffs(
  order_id uuid not null references soldkicks_auction_direct.canonical_orders(order_id),
  kind text not null check(kind in ('buyer-order-paid','seller-new-sale')),
  recipient_id uuid not null,
  primary key(order_id,kind)
);
alter table soldkicks_auction_direct.order_shipping_snapshot enable row level security;
alter table soldkicks_auction_direct.canonical_orders enable row level security;
alter table soldkicks_auction_direct.order_notice_handoffs enable row level security;
revoke all on soldkicks_auction_direct.order_shipping_snapshot,soldkicks_auction_direct.canonical_orders,
  soldkicks_auction_direct.order_notice_handoffs from public,anon,authenticated,service_role;

-- This validator follows the same narrow US order shape as the provider
-- Sandbox order contract. It is not postal deliverability verification.
create function soldkicks_auction_direct.order_address_ok(s jsonb)
returns boolean language sql immutable set search_path='' as $ok$
  select case when jsonb_typeof(s)='object' and jsonb_typeof(s->'address')='object' then coalesce(
    s-array['name','address']='{}'::jsonb and jsonb_typeof(s->'name')='string'
      and char_length(btrim(s->>'name')) between 1 and 120 and s->>'name' !~ '[[:cntrl:]]'
      and (s->'address')-array['line1','line2','city','state','postal_code','country']='{}'::jsonb
      and jsonb_typeof(s->'address'->'line1')='string'
      and char_length(btrim(s->'address'->>'line1')) between 1 and 150 and s->'address'->>'line1' !~ '[[:cntrl:]]'
      and (not(s->'address'?'line2') or (jsonb_typeof(s->'address'->'line2')='string'
        and char_length(s->'address'->>'line2')<=100 and s->'address'->>'line2' !~ '[[:cntrl:]]'))
      and jsonb_typeof(s->'address'->'city')='string'
      and char_length(btrim(s->'address'->>'city')) between 1 and 100 and s->'address'->>'city' !~ '[[:cntrl:]]'
      and jsonb_typeof(s->'address'->'state')='string' and s->'address'->>'state' ~ '^[A-Z]{2}$'
      and jsonb_typeof(s->'address'->'postal_code')='string' and s->'address'->>'postal_code' ~ '^[0-9]{5}(-[0-9]{4})?$'
      and s->'address'->>'country'='US',false) else false end
$ok$;
revoke all on function soldkicks_auction_direct.order_address_ok(jsonb) from public,anon,authenticated,service_role;

-- Trusted caller may use only the buyer's already authorized and server-owned
-- address. No request may add or update a shipping snapshot after an attempt.
create function public.soldkicks_auction_seal_winner_shipping(
  p_round uuid,p_claim uuid,p_buyer uuid,p_consent uuid,p_address jsonb
) returns boolean language plpgsql security definer set search_path='' as $seal$
declare c soldkicks_auction_direct.claims%rowtype; s soldkicks_auction_direct.order_shipping_snapshot%rowtype;
begin
  if p_claim is null or p_buyer is null or p_consent is null or not soldkicks_auction_direct.order_address_ok(p_address)
    then return false; end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or c.claim_key<>p_claim or c.buyer_id<>p_buyer or c.consent_id<>p_consent
    then return false; end if;
  select * into s from soldkicks_auction_direct.order_shipping_snapshot where round_id=p_round;
  if found then return s.claim_key=p_claim and s.shipping=p_address; end if;
  if c.state<>'reserved' or c.stripe_intent is not null or
    exists(select 1 from soldkicks_auction_direct.provider_attempts where round_id=p_round)
    then return false; end if;
  insert into soldkicks_auction_direct.order_shipping_snapshot(round_id,claim_key,bid_id,buyer_id,consent_id,shipping)
    values(p_round,p_claim,c.bid_id,p_buyer,p_consent,p_address);
  return true;
end;
$seal$;

create function public.soldkicks_auction_apply_paid_handoff(p_round uuid)
returns jsonb language plpgsql security definer set search_path='' as $apply$
declare h soldkicks_auction_direct.terminal_handoffs%rowtype; c soldkicks_auction_direct.claims%rowtype;
  r soldkicks_auction_direct.due_rounds%rowtype; snap soldkicks_auction_direct.order_shipping_snapshot%rowtype;
  item public.sneaker_listings%rowtype; order_id uuid;
begin
  select * into h from soldkicks_auction_direct.terminal_handoffs where round_id=p_round for update;
  if not found or h.action<>'paid_order' then return jsonb_build_object('outcome','unavailable'); end if;
  select co.order_id into order_id from soldkicks_auction_direct.canonical_orders co where co.round_id=p_round;
  if found then return jsonb_build_object('outcome','duplicate','orderId',order_id); end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round;
  if not found or row(c.claim_key,c.stripe_intent,c.buyer_id,c.seller_id,c.seller_account,c.amount_cents,c.fee_cents)
    is distinct from row(h.claim_key,h.intent_id,h.buyer_id,h.seller_id,h.seller_account,h.amount_cents,h.fee_cents)
    or h.buyer_id=h.seller_id or h.fee_cents<>((h.amount_cents*7+50)/100)
    then return jsonb_build_object('outcome','review'); end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round and state='claimed';
  if not found or row(r.seller_id,r.seller_account) is distinct from row(c.seller_id,c.seller_account)
    then return jsonb_build_object('outcome','review'); end if;
  select * into snap from soldkicks_auction_direct.order_shipping_snapshot where round_id=p_round;
  if not found or row(snap.claim_key,snap.bid_id,snap.buyer_id,snap.consent_id)
    is distinct from row(c.claim_key,c.bid_id,c.buyer_id,c.consent_id)
    or not soldkicks_auction_direct.order_address_ok(snap.shipping)
    then return jsonb_build_object('outcome','review'); end if;
  select * into item from public.sneaker_listings where id=r.listing_id for update;
  if not found or item.status<>'active' or item.seller_id<>h.seller_id or item.listing_type<>'live_auction'
    or item.is_official is not false or item.is_dropship is not false
    or exists(select 1 from public.orders o where o.listing_id=r.listing_id and o.status not in ('expired','failed','cancelled'))
    then return jsonb_build_object('outcome','review'); end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
    checkout_expires_at,status,shipping,checkout_buyer_name,payment_livemode,is_official,is_dropship,
    stripe_payment_intent_id,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
  values(r.listing_id,h.buyer_id,h.seller_id,h.amount_cents,h.fee_cents,h.seller_account,
    clock_timestamp(),'awaiting_shipment',snap.shipping,snap.shipping->>'name',true,false,false,h.intent_id,
    concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1])
  returning id into order_id;
  insert into soldkicks_auction_direct.canonical_orders values(p_round,order_id,h.intent_id);
  insert into soldkicks_auction_direct.order_notice_handoffs values
    (order_id,'buyer-order-paid',h.buyer_id),(order_id,'seller-new-sale',h.seller_id);
  update public.sneaker_listings set status='sold' where id=r.listing_id and status='active';
  if not found then raise exception 'Canonical listing transition failed'; end if;
  return jsonb_build_object('outcome','applied','orderId',order_id);
exception when unique_violation then
  -- Atomic: collision does not consume the listing or leave an orphan order.
  return jsonb_build_object('outcome','review');
end;
$apply$;

revoke all on function public.soldkicks_auction_seal_winner_shipping(uuid,uuid,uuid,uuid,jsonb),
  public.soldkicks_auction_apply_paid_handoff(uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_seal_winner_shipping(uuid,uuid,uuid,uuid,jsonb),
  public.soldkicks_auction_apply_paid_handoff(uuid) to service_role;
commit;
