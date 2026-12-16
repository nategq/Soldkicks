-- Review candidate only; apply after the closed ordinary Buy Now live-beta candidate.
-- Installation accepts no buyer or order. Do not arm or mount without separate authorization.
begin;
set local lock_timeout='700ms';
set local statement_timeout='6s';
lock table public.ordinary_buy_now_orders in share row exclusive mode;
do $preflight$ begin
  if exists(select from public.ordinary_buy_now_orders where livemode) then
    raise exception 'Existing live ordinary orders need reconciliation before mounting the single-order pilot';
  end if;
end $preflight$;

create table soldkicks_buy_now_live_beta.single_order_pilot(
  singleton boolean primary key check(singleton),
  enabled boolean not null default false,
  buyer_id uuid references public.marketplace_profiles(id),
  seller_id uuid references public.ordinary_buy_now_sellers(user_id),
  listing_id uuid references public.sneaker_listings(id),
  destination text check(destination ~ '^acct_[A-Za-z0-9]+$'),
  total_cents integer check(total_cents between 500 and 25000),
  ship_to_sha256 text check(ship_to_sha256 ~ '^[0-9a-f]{64}$'),
  claimed_order_id uuid unique references public.ordinary_buy_now_orders(id),
  check (not enabled or (buyer_id is not null and seller_id is not null and buyer_id<>seller_id
    and listing_id is not null and destination is not null and total_cents is not null and ship_to_sha256 is not null))
);
insert into soldkicks_buy_now_live_beta.single_order_pilot(singleton) values(true);
alter table soldkicks_buy_now_live_beta.single_order_pilot enable row level security;
revoke all on soldkicks_buy_now_live_beta.single_order_pilot from public,anon,authenticated,service_role;

create function soldkicks_buy_now_live_beta.preserve_single_order_claim()
returns trigger language plpgsql set search_path='' as $fn$
begin
  if tg_op='DELETE' or (old.claimed_order_id is not null and
     row(new.buyer_id,new.seller_id,new.listing_id,new.destination,new.total_cents,new.ship_to_sha256,new.claimed_order_id)
     is distinct from row(old.buyer_id,old.seller_id,old.listing_id,old.destination,old.total_cents,old.ship_to_sha256,old.claimed_order_id)) then
    raise exception 'Single-order pilot claim is permanent';
  end if;
  return new;
end $fn$;
revoke all on function soldkicks_buy_now_live_beta.preserve_single_order_claim()
  from public,anon,authenticated,service_role;
create trigger preserve_single_order_claim before update or delete on soldkicks_buy_now_live_beta.single_order_pilot
  for each row execute function soldkicks_buy_now_live_beta.preserve_single_order_claim();

-- Retain the reviewed cap/terminal-evidence check as an internal function.
alter function public.ordinary_buy_now_live_beta_authorized(uuid,uuid)
  set schema soldkicks_buy_now_live_beta;
revoke all on function soldkicks_buy_now_live_beta.ordinary_buy_now_live_beta_authorized(uuid,uuid)
  from public,anon,authenticated,service_role;

create function public.ordinary_buy_now_live_beta_authorized(p_order uuid,p_buyer uuid)
returns boolean language sql security definer set search_path='' as $fn$
  select exists(
    select from soldkicks_buy_now_live_beta.single_order_pilot p
    join public.ordinary_buy_now_orders o on o.id=p.claimed_order_id
    where p.singleton and p.enabled and p.claimed_order_id=p_order and o.buyer_id=p_buyer
      and p.buyer_id=o.buyer_id and p.seller_id=o.seller_id and p.listing_id=o.listing_id
      and p.destination=o.destination and p.total_cents=o.total_cents
  ) and soldkicks_buy_now_live_beta.ordinary_buy_now_live_beta_authorized(p_order,p_buyer)
$fn$;
revoke all on function public.ordinary_buy_now_live_beta_authorized(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.ordinary_buy_now_live_beta_authorized(uuid,uuid) to service_role;

-- The old signature must never bypass the approved-destination check.
revoke all on function public.reserve_ordinary_buy_now_live_beta(uuid,uuid)
  from public,anon,authenticated,service_role;

create function public.reserve_ordinary_buy_now_live_beta(p_listing uuid,p_buyer uuid,p_ship_to_sha256 text)
returns public.ordinary_buy_now_orders language plpgsql security definer set search_path='' as $fn$
declare
  pilot soldkicks_buy_now_live_beta.single_order_pilot%rowtype;
  purchase public.ordinary_buy_now_orders;
begin
  -- Resolve the exact buyer/listing before touching inventory. The singleton
  -- serializes first attempts; a failure rolls back both stock and pilot claim.
  select * into pilot from soldkicks_buy_now_live_beta.single_order_pilot
    where singleton and enabled and buyer_id=p_buyer and listing_id=p_listing
      and ship_to_sha256=p_ship_to_sha256 for update;
  if not found then raise exception 'Ordinary live beta checkout is unavailable'; end if;
  if pilot.claimed_order_id is not null then
    select * into purchase from public.ordinary_buy_now_orders where id=pilot.claimed_order_id;
  else
    insert into soldkicks_buy_now_live_beta.reservation_context(backend_pid,transaction_id,listing_id,buyer_id)
      values(pg_catalog.pg_backend_pid(),pg_catalog.pg_current_xact_id(),p_listing,p_buyer);
    purchase:=public.reserve_ordinary_buy_now(p_listing,p_buyer,true);
    delete from soldkicks_buy_now_live_beta.reservation_context
      where backend_pid=pg_catalog.pg_backend_pid() and transaction_id=pg_catalog.pg_current_xact_id_if_assigned();
    if purchase.buyer_id is distinct from pilot.buyer_id or purchase.seller_id is distinct from pilot.seller_id
      or purchase.listing_id is distinct from pilot.listing_id or purchase.destination is distinct from pilot.destination
      or purchase.total_cents is distinct from pilot.total_cents then
      raise exception 'Ordinary live beta checkout is unavailable';
    end if;
    update soldkicks_buy_now_live_beta.single_order_pilot set claimed_order_id=purchase.id where singleton;
  end if;
  if not public.ordinary_buy_now_live_beta_authorized(purchase.id,p_buyer) then
    raise exception 'Ordinary live beta checkout is unavailable';
  end if;
  return purchase;
end $fn$;

revoke all on function public.reserve_ordinary_buy_now_live_beta(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.reserve_ordinary_buy_now_live_beta(uuid,uuid,text) to service_role;

-- Stopping authorization is not expiry of a hosted Stripe Checkout. Operator
-- stop must also expire/reconcile an already-issued test/live provider session.
commit;
