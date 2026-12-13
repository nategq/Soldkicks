-- Apply only to the reviewed SoldKicks Sandbox after the beta caps candidate.
-- Adds no runtime grants, attaches no trigger and keeps intake closed.
begin;
set local lock_timeout='700ms';
set local statement_timeout='6s';
create table soldkicks_ordinary_beta_review.reservation_context (
  backend_pid integer not null,
  transaction_id pg_catalog.xid8 not null,
  listing_id uuid not null,
  buyer_id uuid not null,
  primary key (backend_pid,transaction_id)
);
alter table soldkicks_ordinary_beta_review.reservation_context enable row level security;
revoke all on soldkicks_ordinary_beta_review.reservation_context from public, anon, authenticated, service_role;

create or replace function soldkicks_ordinary_beta_review.guard_new_hold()
returns trigger language plpgsql security definer set search_path = '' as $fn$
declare
  context soldkicks_ordinary_beta_review.reservation_context%rowtype;
  limits soldkicks_ordinary_beta_review.controls%rowtype;
  invited bigint;
  seller_open bigint;
  platform_open bigint;
begin
  if tg_op <> 'INSERT' or tg_table_schema <> 'public' or tg_table_name <> 'ordinary_buy_now_orders'
  then raise exception 'Ordinary beta checkout is unavailable'; end if;
  select * into context from soldkicks_ordinary_beta_review.reservation_context
    where backend_pid=pg_catalog.pg_backend_pid() and transaction_id=pg_catalog.pg_current_xact_id_if_assigned();
  if not found then return new; end if;
  if new.listing_id is distinct from context.listing_id or new.buyer_id is distinct from context.buyer_id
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
    coalesce(sum(total_cents) filter (where exists(select 1 from soldkicks_ordinary_beta_review.admitted_holds a where a.order_id=o.id)),0)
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

create or replace function public.ordinary_buy_now_cap_rehearsal_authorized(p_order uuid,p_buyer uuid)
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
        where not active.livemode and public.ordinary_buy_now_cap_rehearsal_order_attested(active.id)
        and soldkicks_ordinary_beta_review.counts_against_capacity(active.id,active.state,active.hold_reason,active.charge_id)) <= c.max_platform_open_cents
  )
$fn$;

create or replace function public.reserve_ordinary_buy_now_cap_rehearsal(p_listing uuid,p_buyer uuid)
returns public.ordinary_buy_now_orders language plpgsql security definer set search_path='' as $fn$
declare
  purchase public.ordinary_buy_now_orders;
begin
  -- Stored by the wrapper, not set by callers or request metadata.
  insert into soldkicks_ordinary_beta_review.reservation_context(backend_pid,transaction_id,listing_id,buyer_id)
    values(pg_catalog.pg_backend_pid(),pg_catalog.pg_current_xact_id(),p_listing,p_buyer);
  purchase := public.reserve_ordinary_buy_now(p_listing,p_buyer,false);
  delete from soldkicks_ordinary_beta_review.reservation_context
    where backend_pid=pg_catalog.pg_backend_pid() and transaction_id=pg_catalog.pg_current_xact_id_if_assigned();
  if not public.ordinary_buy_now_cap_rehearsal_authorized(purchase.id,p_buyer) then
    raise exception 'Ordinary beta checkout is unavailable';
  end if;
  return purchase;
end
$fn$;

revoke all on function soldkicks_ordinary_beta_review.guard_new_hold(),
  public.ordinary_buy_now_cap_rehearsal_authorized(uuid,uuid),
  public.reserve_ordinary_buy_now_cap_rehearsal(uuid,uuid) from public, anon, authenticated, service_role;
commit;
