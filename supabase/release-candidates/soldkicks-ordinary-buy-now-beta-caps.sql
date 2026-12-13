-- Dormant Sandbox review candidate. No trigger or routine grant is installed.
-- Test-only. Do not apply to shared Sandbox or Production without review.
begin;

create schema soldkicks_ordinary_beta_review;
revoke all on schema soldkicks_ordinary_beta_review from public, anon, authenticated, service_role;

create table soldkicks_ordinary_beta_review.controls (
  livemode boolean primary key check (not livemode),
  intake_open boolean not null default false,
  revision bigint not null default 0,
  max_sellers integer not null default 3 check (max_sellers between 1 and 3),
  max_order_cents integer not null default 25000 check (max_order_cents between 500 and 25000),
  max_seller_open integer not null default 1 check (max_seller_open = 1),
  max_platform_open_cents integer not null default 75000 check (max_platform_open_cents between 500 and 75000)
);
insert into soldkicks_ordinary_beta_review.controls(livemode) values (false);

create table soldkicks_ordinary_beta_review.invites (
  livemode boolean not null references soldkicks_ordinary_beta_review.controls(livemode),
  seller_id uuid not null references public.ordinary_buy_now_sellers(user_id),
  destination text not null check (destination ~ '^acct_[A-Za-z0-9]+$'),
  enabled boolean not null default false,
  primary key (livemode, seller_id),
  unique (livemode, destination)
);

alter table soldkicks_ordinary_beta_review.controls enable row level security;
alter table soldkicks_ordinary_beta_review.invites enable row level security;
revoke all on all tables in schema soldkicks_ordinary_beta_review
  from public, anon, authenticated, service_role;

-- Provenance is recorded inside the same transaction as an admitted order.
-- The foreign key is deferred because the stamp is written by BEFORE INSERT.
create table soldkicks_ordinary_beta_review.admitted_holds (
  order_id uuid primary key references public.ordinary_buy_now_orders(id) deferrable initially deferred,
  buyer_id uuid not null,
  seller_id uuid not null,
  destination text not null check (destination ~ '^acct_[A-Za-z0-9]+$'),
  total_cents integer not null check (total_cents between 500 and 25000)
);
alter table soldkicks_ordinary_beta_review.admitted_holds enable row level security;
revoke all on soldkicks_ordinary_beta_review.admitted_holds from public, anon, authenticated, service_role;

-- Historical proof survives pauses, invite revocation and terminal orders.
create function public.ordinary_buy_now_cap_rehearsal_order_attested(p_order uuid)
returns boolean language sql stable security definer set search_path='' as $fn$
  select exists (
    select 1 from public.ordinary_buy_now_orders o
    join soldkicks_ordinary_beta_review.admitted_holds a on a.order_id=o.id
      and a.buyer_id=o.buyer_id and a.seller_id=o.seller_id
      and a.destination=o.destination and a.total_cents=o.total_cents
    where o.id=p_order and not o.livemode
  )
$fn$;
revoke all on function public.ordinary_buy_now_cap_rehearsal_order_attested(uuid)
  from public, anon, authenticated, service_role;

-- This private ledger is evidence of completed financial reconciliation,
-- not a refund command. A trusted future writer must retrieve the exact
-- connected-account charge and confirm that the entire refund succeeded.
create table soldkicks_ordinary_beta_review.full_refund_dispositions (
  order_id uuid primary key references public.ordinary_buy_now_orders(id),
  charge_id text not null unique check (charge_id ~ '^ch_[A-Za-z0-9]+$'),
  event_reference text not null unique check (event_reference ~ '^evt_[A-Za-z0-9]+$'),
  verified_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_beta_review.full_refund_dispositions enable row level security;
revoke all on soldkicks_ordinary_beta_review.full_refund_dispositions from public, anon, authenticated, service_role;

create function soldkicks_ordinary_beta_review.record_full_refund(
  p_order uuid,p_account text,p_charge text,p_amount integer,p_event text,p_disputed boolean
) returns boolean language plpgsql security invoker set search_path='' as $fn$
declare
  o public.ordinary_buy_now_orders%rowtype;
begin
  -- Lock the order before the shared controls, as in the existing reservation
  -- path. Serialize capacity changes with the reservation ceiling checks.
  select * into o from public.ordinary_buy_now_orders where id=p_order for update;
  if not found or o.livemode or o.state not in ('paid','blocked') or o.paid_at is null
    or o.hold_reason is distinct from 'refund-review' or p_disputed is distinct from false
    or o.destination is distinct from p_account or o.charge_id is distinct from p_charge
    or p_amount is distinct from o.total_cents or p_event is null
    or p_event !~ '^evt_[A-Za-z0-9]+$' then return false; end if;
  update soldkicks_ordinary_beta_review.controls set revision=revision+1 where not livemode;
  if not found then return false; end if;
  insert into soldkicks_ordinary_beta_review.full_refund_dispositions(order_id,charge_id,event_reference)
    values(o.id,o.charge_id,p_event) on conflict do nothing;
  return exists (select 1 from soldkicks_ordinary_beta_review.full_refund_dispositions f
    where f.order_id=o.id and f.charge_id=o.charge_id and f.event_reference=p_event);
end
$fn$;
revoke all on function soldkicks_ordinary_beta_review.record_full_refund(uuid,text,text,integer,text,boolean)
  from public, anon, authenticated, service_role;

-- Verified delivery is an alternate way to retire an unresolved slot.
-- Caller must validate a signed provider payload before calling this dormant
-- candidate. Never treat label registration or pickup alone as delivery.
create table soldkicks_ordinary_beta_review.delivery_dispositions (
  order_id uuid primary key references public.ordinary_buy_now_orders(id),
  charge_id text not null unique check (charge_id ~ '^ch_[A-Za-z0-9]+$'),
  reference text not null unique check (reference ~ '^[a-f0-9]{64}$'),
  delivered_at timestamptz not null
);
alter table soldkicks_ordinary_beta_review.delivery_dispositions enable row level security;
revoke all on soldkicks_ordinary_beta_review.delivery_dispositions from public, anon, authenticated, service_role;

create function soldkicks_ordinary_beta_review.record_verified_delivery(
  p_order uuid,p_charge text,p_tag text,p_carrier integer,p_delivery timestamptz,p_reference text
) returns boolean language plpgsql security invoker set search_path='' as $fn$
declare
  o public.ordinary_buy_now_orders%rowtype;
begin
  select * into o from public.ordinary_buy_now_orders where id=p_order for update;
  if not found or o.livemode or o.state<>'paid' or o.hold_reason is not null
    or o.charge_id is null or p_charge is distinct from o.charge_id
    or o.tracking_tag is null or p_tag is distinct from o.tracking_tag
    or o.carrier_code is null or p_carrier is distinct from o.carrier_code
    or o.registered_at is null or o.pickup_at is null
    or p_delivery is null or p_delivery<=o.pickup_at or p_delivery>clock_timestamp()
    or p_delivery<clock_timestamp()-interval '7 days'
    or p_reference is null or p_reference !~ '^[a-f0-9]{64}$' then return false; end if;
  update soldkicks_ordinary_beta_review.controls set revision=revision+1 where not livemode;
  if not found then return false; end if;
  insert into soldkicks_ordinary_beta_review.delivery_dispositions(order_id,charge_id,reference,delivered_at)
    values(o.id,o.charge_id,p_reference,p_delivery) on conflict do nothing;
  return exists (select 1 from soldkicks_ordinary_beta_review.delivery_dispositions d
    where d.order_id=o.id and d.charge_id=o.charge_id and d.reference=p_reference and d.delivered_at=p_delivery);
end
$fn$;
revoke all on function soldkicks_ordinary_beta_review.record_verified_delivery(uuid,text,text,integer,timestamptz,text)
  from public, anon, authenticated, service_role;

-- A later dispute or carrier hold makes the order count again.
-- Do not release capacity on elapsed time or pickup.
create function soldkicks_ordinary_beta_review.counts_against_capacity(
  p_order uuid,p_state text,p_hold text,p_charge text
) returns boolean language sql stable security invoker set search_path='' as $fn$
  select p_state<>'void' and not (
    p_hold is not distinct from 'refund-review' and p_state in ('paid','blocked')
    and exists(select 1 from soldkicks_ordinary_beta_review.full_refund_dispositions f
      where f.order_id=p_order and f.charge_id=p_charge)
  ) and not (
    p_hold is null and p_state='paid'
    and exists(select 1 from soldkicks_ordinary_beta_review.delivery_dispositions d
      where d.order_id=p_order and d.charge_id=p_charge)
  );
$fn$;
revoke all on function soldkicks_ordinary_beta_review.counts_against_capacity(uuid,text,text,text)
  from public, anon, authenticated, service_role;

-- The future canonical reservation writer would mount this before order INSERT,
-- not call it as a separate preflight request. Keep listing -> seller -> control
-- lock order. The actual update serializes writers across different listings
-- and makes stale higher-isolation snapshots fail instead of oversubscribing.
-- A future invite writer must acquire this same control lock before mutation.
create function soldkicks_ordinary_beta_review.guard_new_hold()
returns trigger language plpgsql security definer set search_path = '' as $fn$
declare
  limits soldkicks_ordinary_beta_review.controls%rowtype;
  invited bigint;
  seller_open bigint;
  platform_open bigint;
begin
  if tg_op <> 'INSERT' or tg_table_schema <> 'public' or tg_table_name <> 'ordinary_buy_now_orders'
    or new.livemode is distinct from false or new.state is distinct from 'reserved'
    or new.total_cents is null or new.total_cents not between 500 and 25000 then
    raise exception 'Ordinary beta checkout is unavailable';
  end if;

  update soldkicks_ordinary_beta_review.controls set revision = revision + 1
    where livemode = new.livemode and intake_open
    returning * into limits;
  if not found or new.total_cents > limits.max_order_cents then raise exception 'Ordinary beta checkout is unavailable'; end if;

  select count(*) into invited from soldkicks_ordinary_beta_review.invites
    where livemode = new.livemode and enabled;
  if invited not between 1 and limits.max_sellers or not exists (
    select 1 from soldkicks_ordinary_beta_review.invites
    where livemode = new.livemode and seller_id = new.seller_id
      and destination = new.destination and enabled
  ) then raise exception 'Ordinary beta checkout is unavailable'; end if;

  -- Deliberately conservative: paid or blocked orders remain counted. Elapsed
  -- time, pickup, or a submitted tracking number are not financial resolution.
  -- The existing RPC can only void a reservation that is safe to release.
  -- Only a reconciled full refund or verified terminal delivery can clear paid capacity.
  select
    count(*) filter (where seller_id = new.seller_id),
    coalesce(sum(total_cents), 0)
    into seller_open, platform_open
    from public.ordinary_buy_now_orders o
    where o.livemode = new.livemode and soldkicks_ordinary_beta_review.counts_against_capacity(o.id,o.state,o.hold_reason,o.charge_id);

  if seller_open >= limits.max_seller_open or platform_open + new.total_cents > limits.max_platform_open_cents
    then raise exception 'Ordinary beta checkout is unavailable'; end if;
  insert into soldkicks_ordinary_beta_review.admitted_holds(order_id,buyer_id,seller_id,destination,total_cents)
    values(new.id,new.buyer_id,new.seller_id,new.destination,new.total_cents);
  return new;
end;
$fn$;
revoke all on function soldkicks_ordinary_beta_review.guard_new_hold()
  from public, anon, authenticated, service_role;
-- Replays bypass the INSERT guard by design. Before Stripe creation or
-- returning a URL, read back the exact authenticated Sandbox reservation.
-- Without a mounted trigger this returns false, never unmetered Checkout.
create function public.ordinary_buy_now_cap_rehearsal_authorized(p_order uuid,p_buyer uuid)
returns boolean language sql security invoker set search_path='' as $fn$
  select exists (
    select 1 from public.ordinary_buy_now_orders o
    join soldkicks_ordinary_beta_review.controls c on c.livemode=o.livemode and c.intake_open
    join soldkicks_ordinary_beta_review.invites i on i.livemode=o.livemode
      and i.seller_id=o.seller_id and i.destination=o.destination and i.enabled
    where o.id=p_order and o.buyer_id=p_buyer and not o.livemode and o.state='reserved'
      and public.ordinary_buy_now_cap_rehearsal_order_attested(o.id)
      and o.hold_reason is null and o.expires_at>clock_timestamp()
      and o.total_cents between 500 and c.max_order_cents
      and exists (select 1 from pg_catalog.pg_trigger t
        where t.tgrelid='public.ordinary_buy_now_orders'::regclass
          and t.tgname='ordinary_buy_now_beta_rehearsal_guard' and t.tgenabled='O'
          and t.tgfoid='soldkicks_ordinary_beta_review.guard_new_hold()'::regprocedure)
      and (select count(*) from soldkicks_ordinary_beta_review.invites active
        where not active.livemode and active.enabled) between 1 and c.max_sellers
      and (select count(*) from public.ordinary_buy_now_orders active where not active.livemode
        and active.seller_id=o.seller_id and soldkicks_ordinary_beta_review.counts_against_capacity(active.id,active.state,active.hold_reason,active.charge_id)) <= c.max_seller_open
      and (select coalesce(sum(active.total_cents),0) from public.ordinary_buy_now_orders active
        where not active.livemode and soldkicks_ordinary_beta_review.counts_against_capacity(active.id,active.state,active.hold_reason,active.charge_id)) <= c.max_platform_open_cents
  )
$fn$;
revoke all on function public.ordinary_buy_now_cap_rehearsal_authorized(uuid,uuid)
  from public, anon, authenticated, service_role;
-- A denial rolls back the canonical reserve call, even if the trigger was
-- not installed. This wrapper cannot target live orders.
create function public.reserve_ordinary_buy_now_cap_rehearsal(p_listing uuid,p_buyer uuid)
returns public.ordinary_buy_now_orders language plpgsql security invoker set search_path='' as $fn$
declare
  purchase public.ordinary_buy_now_orders;
begin
  purchase := public.reserve_ordinary_buy_now(p_listing,p_buyer,false);
  if not public.ordinary_buy_now_cap_rehearsal_authorized(purchase.id,p_buyer) then
    raise exception 'Ordinary beta checkout is unavailable';
  end if;
  return purchase;
end
$fn$;
revoke all on function public.reserve_ordinary_buy_now_cap_rehearsal(uuid,uuid)
  from public, anon, authenticated, service_role;
-- Only a reviewed explicit Sandbox mount may attach the trigger and grant
-- its dedicated trusted role the minimum execution/serialization privileges.
commit;
