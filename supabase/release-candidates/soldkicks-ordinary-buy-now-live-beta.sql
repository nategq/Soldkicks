-- Review candidate only. Requires explicit authorization before a live mount.
-- Default-closed. No credentials, invites, live orders or activation are created.
begin;
set local lock_timeout='700ms';
set local statement_timeout='6s';
-- Existing unattested live orders would require a separately reviewed migration.
lock table public.ordinary_buy_now_orders in share row exclusive mode;
do $preflight$ begin
  if exists(select from public.ordinary_buy_now_orders where livemode) then
    raise exception 'Existing live ordinary orders need reconciliation before mounting beta';
  end if;
end $preflight$;

create schema soldkicks_buy_now_live_beta;
revoke all on schema soldkicks_buy_now_live_beta from public, anon, authenticated, service_role;

create table soldkicks_buy_now_live_beta.controls(
  singleton boolean primary key check(singleton),
  intake_open boolean not null default false,
  revision bigint not null default 0,
  max_sellers integer not null default 3 check(max_sellers between 1 and 3),
  max_order_cents integer not null default 25000 check(max_order_cents between 500 and 25000),
  max_seller_open integer not null default 1 check(max_seller_open=1),
  max_platform_open_cents integer not null default 75000 check(max_platform_open_cents between max_order_cents and 75000)
);
insert into soldkicks_buy_now_live_beta.controls(singleton) values (true);

create table soldkicks_buy_now_live_beta.invites(
  seller_id uuid primary key references public.ordinary_buy_now_sellers(user_id),
  destination text not null unique check(destination ~ '^acct_[A-Za-z0-9]+$'),
  enabled boolean not null default false
);
-- Private operator-reviewed destinations only. One exact recipient/address per
-- pilot buyer. Approved checkout destinations are not exposed through the API.
-- The evidence reference points to a private carrier-address verification record;
-- verifying the actual street address and end recipient is an operator duty.
create table soldkicks_buy_now_live_beta.buyer_destinations(
  buyer_id uuid primary key references public.marketplace_profiles(id) on delete cascade,
  ship_to jsonb not null,
  evidence_reference uuid not null unique,
  verified_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  enabled boolean not null default false,
  check(expires_at>verified_at and expires_at<=verified_at+interval '30 days'),
  check(coalesce((
    jsonb_typeof(ship_to)='object' and octet_length(ship_to::text)<=4096
    and btrim(ship_to->>'name')<>''
    and btrim(ship_to#>>'{address,line1}')<>''
    and btrim(ship_to#>>'{address,city}')<>''
    and ship_to#>>'{address,country}'='US'
    and ship_to#>>'{address,state}'='OR'
    and ship_to#>>'{address,postal_code}' ~ '^97[0-9]{3}(-[0-9]{4})?$'
  ),false))
);

create table soldkicks_buy_now_live_beta.reservation_context(
  backend_pid integer not null,
  transaction_id pg_catalog.xid8 not null,
  listing_id uuid not null,
  buyer_id uuid not null,
  primary key(backend_pid,transaction_id)
);
create table soldkicks_buy_now_live_beta.admissions(
  order_id uuid primary key references public.ordinary_buy_now_orders(id) deferrable initially deferred,
  buyer_id uuid not null,
  seller_id uuid not null,
  destination text not null,
  total_cents integer not null check(total_cents between 500 and 25000)
);
alter table soldkicks_buy_now_live_beta.controls enable row level security;
alter table soldkicks_buy_now_live_beta.invites enable row level security;
alter table soldkicks_buy_now_live_beta.buyer_destinations enable row level security;
alter table soldkicks_buy_now_live_beta.reservation_context enable row level security;
alter table soldkicks_buy_now_live_beta.admissions enable row level security;
revoke all on all tables in schema soldkicks_buy_now_live_beta from public, anon, authenticated, service_role;

create function public.ordinary_buy_now_live_beta_attested(p_order uuid)
returns boolean language sql stable security definer set search_path='' as $fn$
  select exists(select from public.ordinary_buy_now_orders o
    join soldkicks_buy_now_live_beta.admissions a on a.order_id=o.id and a.buyer_id=o.buyer_id
      and a.seller_id=o.seller_id and a.destination=o.destination and a.total_cents=o.total_cents
    where o.id=p_order and o.livemode)
$fn$;

create table soldkicks_buy_now_live_beta.full_refund_dispositions (
  order_id uuid primary key references public.ordinary_buy_now_orders(id),
  charge_id text not null unique check (charge_id ~ '^ch_[A-Za-z0-9]+$'),
  event_reference text not null unique check (event_reference ~ '^evt_[A-Za-z0-9]+$'),
  verified_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_buy_now_live_beta.full_refund_dispositions enable row level security;
revoke all on soldkicks_buy_now_live_beta.full_refund_dispositions from public, anon, authenticated, service_role;

create function public.ordinary_buy_now_live_beta_full_refund(
  p_order uuid,p_account text,p_charge text,p_amount integer,p_event text,p_disputed boolean
) returns boolean language plpgsql security definer set search_path='' as $fn$
declare
  o public.ordinary_buy_now_orders%rowtype;
begin
  -- Lock the order before the shared controls, as in the existing reservation
  -- path. Serialize capacity changes with the reservation ceiling checks.
  select * into o from public.ordinary_buy_now_orders where id=p_order for update;
  if not found or not o.livemode or o.state not in ('paid','blocked') or o.paid_at is null
    or o.hold_reason is distinct from 'refund-review' or p_disputed is distinct from false
    or o.destination is distinct from p_account or o.charge_id is distinct from p_charge
    or not public.ordinary_buy_now_live_beta_attested(o.id)
    or p_amount is distinct from o.total_cents or p_event is null
    or p_event !~ '^evt_[A-Za-z0-9]+$' then return false; end if;
  update soldkicks_buy_now_live_beta.controls set revision=revision+1 where singleton;
  if not found then return false; end if;
  insert into soldkicks_buy_now_live_beta.full_refund_dispositions(order_id,charge_id,event_reference)
    values(o.id,o.charge_id,p_event) on conflict do nothing;
  return exists (select 1 from soldkicks_buy_now_live_beta.full_refund_dispositions f
    where f.order_id=o.id and f.charge_id=o.charge_id and f.event_reference=p_event);
end
$fn$;
revoke all on function public.ordinary_buy_now_live_beta_full_refund(uuid,text,text,integer,text,boolean)
  from public, anon, authenticated, service_role;

-- Verified delivery is an alternate way to retire an unresolved slot.
-- Caller must validate a signed provider payload before calling this dormant
-- candidate. Never treat label registration or pickup alone as delivery.
create table soldkicks_buy_now_live_beta.delivery_dispositions (
  order_id uuid primary key references public.ordinary_buy_now_orders(id),
  charge_id text not null unique check (charge_id ~ '^ch_[A-Za-z0-9]+$'),
  reference text not null unique check (reference ~ '^[a-f0-9]{64}$'),
  delivered_at timestamptz not null
);
alter table soldkicks_buy_now_live_beta.delivery_dispositions enable row level security;
revoke all on soldkicks_buy_now_live_beta.delivery_dispositions from public, anon, authenticated, service_role;

create function public.ordinary_buy_now_live_beta_delivery(
  p_order uuid,p_charge text,p_tag text,p_carrier integer,p_delivery timestamptz,p_reference text
) returns boolean language plpgsql security definer set search_path='' as $fn$
declare
  o public.ordinary_buy_now_orders%rowtype;
begin
  select * into o from public.ordinary_buy_now_orders where id=p_order for update;
  if not found or not o.livemode or o.state<>'paid' or o.hold_reason is not null
    or o.charge_id is null or p_charge is distinct from o.charge_id
    or o.tracking_tag is null or p_tag is distinct from o.tracking_tag
    or o.carrier_code is null or p_carrier is distinct from o.carrier_code
    or not public.ordinary_buy_now_live_beta_attested(o.id)
    or o.registered_at is null or o.pickup_at is null
    or p_delivery is null or p_delivery<=o.pickup_at or p_delivery>clock_timestamp()
    or p_delivery<clock_timestamp()-interval '7 days'
    or p_reference is null or p_reference !~ '^[a-f0-9]{64}$' then return false; end if;
  update soldkicks_buy_now_live_beta.controls set revision=revision+1 where singleton;
  if not found then return false; end if;
  insert into soldkicks_buy_now_live_beta.delivery_dispositions(order_id,charge_id,reference,delivered_at)
    values(o.id,o.charge_id,p_reference,p_delivery) on conflict do nothing;
  return exists (select 1 from soldkicks_buy_now_live_beta.delivery_dispositions d
    where d.order_id=o.id and d.charge_id=o.charge_id and d.reference=p_reference and d.delivered_at=p_delivery);
end
$fn$;
revoke all on function public.ordinary_buy_now_live_beta_delivery(uuid,text,text,integer,timestamptz,text)
  from public, anon, authenticated, service_role;

-- A later dispute or carrier hold makes the order count again.
-- Do not release capacity on elapsed time or pickup.
create function soldkicks_buy_now_live_beta.counts_against_capacity(
  p_order uuid,p_state text,p_hold text,p_charge text
) returns boolean language sql stable security invoker set search_path='' as $fn$
  select p_state<>'void' and not (
    p_hold is not distinct from 'refund-review' and p_state in ('paid','blocked')
    and exists(select 1 from soldkicks_buy_now_live_beta.full_refund_dispositions f
      where f.order_id=p_order and f.charge_id=p_charge)
  ) and not (
    p_hold is null and p_state='paid'
    and exists(select 1 from soldkicks_buy_now_live_beta.delivery_dispositions d
      where d.order_id=p_order and d.charge_id=p_charge)
  );
$fn$;
revoke all on function soldkicks_buy_now_live_beta.counts_against_capacity(uuid,text,text,text)
  from public, anon, authenticated, service_role;

grant execute on function public.ordinary_buy_now_live_beta_full_refund(uuid,text,text,integer,text,boolean),
  public.ordinary_buy_now_live_beta_delivery(uuid,text,text,integer,timestamptz,text) to service_role;

-- A newly recorded carrier exception, refund or dispute changes resolved
-- exposure. Serialize the change with new reservations. Late disputes can
-- reopen historical exposure; do not accept another order above the caps.
create function soldkicks_buy_now_live_beta.serialize_live_review()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
  update soldkicks_buy_now_live_beta.controls set revision=revision+1 where singleton;
  if not found then raise exception 'Ordinary beta exposure is unavailable'; end if;
  return new;
end $fn$;
revoke all on function soldkicks_buy_now_live_beta.serialize_live_review() from public,anon,authenticated,service_role;
create trigger ordinary_buy_now_live_beta_financial_review before update of hold_reason on public.ordinary_buy_now_orders
  for each row when(new.livemode and old.hold_reason is distinct from new.hold_reason)
  execute function soldkicks_buy_now_live_beta.serialize_live_review();

create function soldkicks_buy_now_live_beta.guard_live_admission()
returns trigger language plpgsql security definer set search_path='' as $fn$
declare
  policy soldkicks_buy_now_live_beta.controls%rowtype;
  active_seller bigint;
  active_platform bigint;
begin
  if tg_op<>'INSERT' or tg_table_schema<>'public' or tg_table_name<>'ordinary_buy_now_orders'
    or new.livemode is distinct from true or new.state is distinct from 'reserved'
    or not exists(select from soldkicks_buy_now_live_beta.reservation_context c
      where c.backend_pid=pg_catalog.pg_backend_pid()
        and c.transaction_id=pg_catalog.pg_current_xact_id_if_assigned()
        and c.listing_id=new.listing_id and c.buyer_id=new.buyer_id) then
    raise exception 'Ordinary live beta checkout is unavailable';
  end if;
  -- Write-lock a singleton, serializing reservations across different listings.
  -- A higher-isolation stale snapshot aborts instead of oversubscribing.
  update soldkicks_buy_now_live_beta.controls set revision=revision+1
    where singleton and intake_open returning * into policy;
  if not found or new.total_cents is null or new.total_cents not between 500 and policy.max_order_cents
    or (select count(*) from soldkicks_buy_now_live_beta.invites where enabled) not between 1 and policy.max_sellers
    or not exists(select from soldkicks_buy_now_live_beta.invites
      where seller_id=new.seller_id and destination=new.destination and enabled) then
    raise exception 'Ordinary live beta checkout is unavailable';
  end if;
  -- Count every unresolved live order including paid or disputed ones.
  -- Only separately verified and immutably bound terminal evidence releases
  -- capacity. Pickup alone, elapsed time and raw provider statuses never do.
  select count(*) filter(where seller_id=new.seller_id),coalesce(sum(total_cents),0)
    into active_seller,active_platform from public.ordinary_buy_now_orders
    where livemode and soldkicks_buy_now_live_beta.counts_against_capacity(id,state,hold_reason,charge_id);
  if active_seller>=policy.max_seller_open or active_platform+new.total_cents>policy.max_platform_open_cents then
    raise exception 'Ordinary live beta checkout is unavailable';
  end if;
  insert into soldkicks_buy_now_live_beta.admissions(order_id,buyer_id,seller_id,destination,total_cents)
    values(new.id,new.buyer_id,new.seller_id,new.destination,new.total_cents);
  return new;
end $fn$;
revoke all on function soldkicks_buy_now_live_beta.guard_live_admission() from public, anon, authenticated, service_role;
create trigger ordinary_buy_now_live_beta_guard before insert on public.ordinary_buy_now_orders
for each row when (new.livemode) execute function soldkicks_buy_now_live_beta.guard_live_admission();

create function public.ordinary_buy_now_live_beta_authorized(p_order uuid,p_buyer uuid,p_ship_to jsonb)
returns boolean language sql security definer set search_path='' as $fn$
  select exists(select from public.ordinary_buy_now_orders o
    join soldkicks_buy_now_live_beta.controls c on c.singleton and c.intake_open
    join soldkicks_buy_now_live_beta.invites i on i.seller_id=o.seller_id
      and i.destination=o.destination and i.enabled
    join soldkicks_buy_now_live_beta.buyer_destinations b on b.buyer_id=o.buyer_id
      and b.ship_to=o.beta_ship_to and b.enabled
      and b.verified_at<=clock_timestamp() and b.expires_at>clock_timestamp()
    where o.id=p_order and o.beta_ship_to=p_ship_to and o.buyer_id=p_buyer and o.livemode and o.state='reserved'
      and o.hold_reason is null and o.expires_at>clock_timestamp()
      and o.total_cents between 500 and c.max_order_cents
      and public.ordinary_buy_now_live_beta_attested(o.id)
      and exists(select from pg_catalog.pg_trigger t
        where t.tgrelid='public.ordinary_buy_now_orders'::regclass and t.tgname='ordinary_buy_now_live_beta_guard'
          and t.tgenabled='O' and t.tgfoid='soldkicks_buy_now_live_beta.guard_live_admission()'::regprocedure)
      and (select count(*) from soldkicks_buy_now_live_beta.invites where enabled) between 1 and c.max_sellers
      and (select count(*) from public.ordinary_buy_now_orders active where active.livemode
        and active.seller_id=o.seller_id and soldkicks_buy_now_live_beta.counts_against_capacity(active.id,active.state,active.hold_reason,active.charge_id))<=c.max_seller_open
      and (select coalesce(sum(total_cents),0) from public.ordinary_buy_now_orders
        where livemode and soldkicks_buy_now_live_beta.counts_against_capacity(id,state,hold_reason,charge_id))<=c.max_platform_open_cents)
$fn$;

create function public.reserve_ordinary_buy_now_live_beta(p_listing uuid,p_buyer uuid,p_ship_to jsonb)
returns public.ordinary_buy_now_orders language plpgsql security definer set search_path='' as $fn$
declare purchase public.ordinary_buy_now_orders;
begin
  perform 1 from soldkicks_buy_now_live_beta.buyer_destinations b
    where b.buyer_id=p_buyer and b.ship_to=p_ship_to and b.enabled
      and b.verified_at<=clock_timestamp() and b.expires_at>clock_timestamp() for share;
  if not found then raise exception 'Ordinary live beta checkout is unavailable'; end if;
  insert into soldkicks_buy_now_live_beta.reservation_context(backend_pid,transaction_id,listing_id,buyer_id)
    values(pg_catalog.pg_backend_pid(),pg_catalog.pg_current_xact_id(),p_listing,p_buyer);
  purchase:=public.reserve_ordinary_buy_now(p_listing,p_buyer,true);
  delete from soldkicks_buy_now_live_beta.reservation_context
    where backend_pid=pg_catalog.pg_backend_pid() and transaction_id=pg_catalog.pg_current_xact_id_if_assigned();
  -- Freeze the admitted address inside the same transaction as the stock
  -- reservation. A retry may use only that exact address, never re-pin.
  if purchase.beta_ship_to is null then
    update public.ordinary_buy_now_orders set beta_ship_to=p_ship_to
      where id=purchase.id and beta_ship_to is null returning * into purchase;
  end if;
  if not public.ordinary_buy_now_live_beta_authorized(purchase.id,p_buyer,p_ship_to) then
    raise exception 'Ordinary live beta checkout is unavailable';
  end if;
  return purchase;
end $fn$;
revoke all on function public.ordinary_buy_now_live_beta_attested(uuid),
  public.ordinary_buy_now_live_beta_authorized(uuid,uuid,jsonb),public.reserve_ordinary_buy_now_live_beta(uuid,uuid,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.ordinary_buy_now_live_beta_attested(uuid),
  public.ordinary_buy_now_live_beta_authorized(uuid,uuid,jsonb),public.reserve_ordinary_buy_now_live_beta(uuid,uuid,jsonb)
  to service_role;
commit;
