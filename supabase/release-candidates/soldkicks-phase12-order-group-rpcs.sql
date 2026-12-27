-- Phase12-C order-group RPC candidates: review candidate only. NOT APPLIED.
-- Companion to soldkicks-phase12-order-groups.sql (apply that first, in a
-- disposable rehearsal). Default-closed, test-mode only: reservation intake
-- requires controls.intake_open (defaults false), livemode is forbidden by
-- constraint on every row these functions can write, and no grants are
-- issued here. A later reviewed change must add service_role execute grants
-- for exactly these two functions plus buyer/seller/listing foreign keys.
--
-- Reservation semantics (mirrored by src/lib/order-group-reservation.mjs):
-- atomic all-or-nothing across every listing in the group, short shared TTL
-- (300-3600s), per-child idempotency keys, NY ship-to refused per group and
-- per child, 7% direct-charge fee re-checked by the children constraints.
-- Listings are advisory-locked in sorted listing_id order so competing
-- groups serialize instead of deadlocking; the partial unique index on
-- items(listing_id) is the final fence.
begin;
set local lock_timeout = '700ms';
set local statement_timeout = '6s';

create function soldkicks_phase12_order_groups.phase12_order_group_reserve(
  p_group_id uuid,
  p_buyer_id uuid,
  p_flow text,
  p_livemode boolean,
  p_currency text,
  p_disclosure text,
  p_ship_state text,
  p_ship_postal_code text,
  p_ship_country text,
  p_ttl_seconds integer,
  p_children jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_now timestamptz := clock_timestamp();
  v_expires timestamptz;
  v_child_count integer;
  v_merchandise integer;
  v_fees integer;
  v_listing uuid;
  v_child jsonb;
  v_child_id uuid;
  v_item jsonb;
begin
  if p_livemode is distinct from false or p_flow <> 'soldkicks-order-group-v1'
     or p_currency <> 'usd' then
    raise exception 'order_group_live_not_authorized';
  end if;
  if p_ttl_seconds is null or p_ttl_seconds < 300 or p_ttl_seconds > 3600 then
    raise exception 'order_group_invalid_ttl';
  end if;
  if jsonb_typeof(p_children) <> 'array' then
    raise exception 'order_group_invalid_children';
  end if;
  v_child_count := jsonb_array_length(p_children);
  if v_child_count < 1 or v_child_count > 10 then
    raise exception 'order_group_invalid_children';
  end if;
  -- NY exclusion, group ship-to (per-child verdicts checked below).
  if p_ship_country <> 'US' or p_ship_state = 'NY'
     or p_ship_postal_code ~ '^(005\d{2}|1[0-4]\d{3}|06390)(-\d{4})?$' then
    raise exception 'order_group_ny_excluded';
  end if;
  for v_child in select value from jsonb_array_elements(p_children) loop
    if (v_child ->> 'ny_excluded')::boolean is distinct from false
       or v_child ->> 'charge_type' <> 'direct'
       or (v_child ->> 'fee_bps')::integer <> 700 then
      raise exception 'order_group_child_blocked';
    end if;
  end loop;

  -- Idempotent replay: the identical group (same buyer, same child digests)
  -- returns the existing reservation even if intake has since closed; the
  -- same group id with different children is a conflict, never an update.
  if exists (select 1 from soldkicks_phase12_order_groups.groups g where g.id = p_group_id) then
    if exists (
      select 1 from soldkicks_phase12_order_groups.groups g
      where g.id = p_group_id and g.buyer_id = p_buyer_id
    ) and not exists (
      (select c.digest from soldkicks_phase12_order_groups.children c where c.group_id = p_group_id)
      except
      (select value ->> 'digest' from jsonb_array_elements(p_children))
    ) and not exists (
      (select value ->> 'digest' from jsonb_array_elements(p_children))
      except
      (select c.digest from soldkicks_phase12_order_groups.children c where c.group_id = p_group_id)
    ) then
      return jsonb_build_object(
        'group_id', p_group_id, 'duplicate', true, 'livemode', false,
        'child_count', v_child_count,
        'state', (select g.state from soldkicks_phase12_order_groups.groups g where g.id = p_group_id));
    end if;
    raise exception 'order_group_conflict';
  end if;

  if not exists (
    select 1 from soldkicks_phase12_order_groups.controls c
    where c.singleton and c.intake_open and not c.livemode_allowed
  ) then
    raise exception 'order_group_intake_closed';
  end if;

  -- Lock every listing in sorted order before checking or holding any:
  -- competing groups serialize on the same first listing, so the check
  -- below cannot race and no partial hold is ever written.
  for v_listing in
    select distinct (item ->> 'listing_id')::uuid
    from jsonb_array_elements(p_children) as child(value),
         jsonb_array_elements(child.value -> 'items') as item
    order by 1
  loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_listing::text, 0));
  end loop;

  -- Lazy expiry sweep: reserved/failed children past their TTL release
  -- their listings; paying (in flight) and paid children keep fencing.
  update soldkicks_phase12_order_groups.children c
     set status = 'expired'
    from soldkicks_phase12_order_groups.groups g
   where c.group_id = g.id and g.expires_at <= v_now
     and c.status in ('reserved', 'failed');
  update soldkicks_phase12_order_groups.items i
     set reservation_status = 'expired'
    from soldkicks_phase12_order_groups.children c
   where i.child_id = c.id and c.status = 'expired'
     and i.reservation_status in ('reserved', 'failed');
  update soldkicks_phase12_order_groups.groups g
     set state = soldkicks_phase12_order_groups.derive_state(g.id)
   where g.expires_at <= v_now and g.state in ('paying', 'partially_paid');

  if exists (
    select 1
    from soldkicks_phase12_order_groups.items i
    where i.reservation_status in ('reserved', 'paying', 'failed', 'paid')
      and i.listing_id in (
        select (item ->> 'listing_id')::uuid
        from jsonb_array_elements(p_children) as child(value),
             jsonb_array_elements(child.value -> 'items') as item)
  ) then
    raise exception 'order_group_listing_conflict';
  end if;

  select sum((value ->> 'merchandise_cents')::integer),
         sum((value ->> 'fee_cents')::integer)
    into v_merchandise, v_fees
    from jsonb_array_elements(p_children);
  v_expires := v_now + make_interval(secs => p_ttl_seconds);

  insert into soldkicks_phase12_order_groups.groups (
    id, buyer_id, state, livemode, currency, child_count, payment_count,
    merchandise_cents, fee_cents, total_cents, disclosure,
    ship_state, ship_postal_code, ship_country, created_at, expires_at)
  values (
    p_group_id, p_buyer_id, 'paying', false, 'usd', v_child_count, v_child_count,
    v_merchandise, v_fees, v_merchandise, p_disclosure,
    p_ship_state, p_ship_postal_code, p_ship_country, v_now, v_expires);

  for v_child in select value from jsonb_array_elements(p_children) loop
    v_child_id := gen_random_uuid();
    insert into soldkicks_phase12_order_groups.children (
      id, group_id, child_index, seller_id, destination, status,
      merchandise_cents, total_cents, fee_cents, fee_bps, charge_type,
      ny_excluded, ny_exclusion_reason, digest, idempotency_key, expires_at)
    values (
      v_child_id, p_group_id,
      (v_child ->> 'child_index')::integer,
      (v_child ->> 'seller_id')::uuid,
      v_child ->> 'destination', 'reserved',
      (v_child ->> 'merchandise_cents')::integer,
      (v_child ->> 'merchandise_cents')::integer,
      (v_child ->> 'fee_cents')::integer, 700, 'direct',
      false, null, v_child ->> 'digest', v_child ->> 'idempotency_key', v_expires);
    for v_item in select value from jsonb_array_elements(v_child -> 'items') loop
      insert into soldkicks_phase12_order_groups.items (
        group_id, child_id, listing_id, quantity, unit_price_cents, line_cents,
        reservation_status)
      values (
        p_group_id, v_child_id, (v_item ->> 'listing_id')::uuid,
        (v_item ->> 'quantity')::integer,
        (v_item ->> 'unit_price_cents')::integer,
        (v_item ->> 'line_cents')::integer, 'reserved');
    end loop;
  end loop;

  return jsonb_build_object(
    'group_id', p_group_id, 'duplicate', false, 'livemode', false,
    'child_count', v_child_count, 'state', 'paying');
end
$fn$;
revoke all on function soldkicks_phase12_order_groups.phase12_order_group_reserve(
  uuid, uuid, text, boolean, text, text, text, text, text, integer, jsonb)
  from public, anon, authenticated, service_role;

-- Webhook fan-in writer. Idempotent by provider event id (unique in events);
-- outcome rules mirror applyChildOutcome(): paid is terminal, a late paid
-- outcome against a terminal/expired child is recorded as
-- reconciliation_required and never applied, duplicates write no state.
-- Intake is not re-checked here: money may already be moving for a reserved
-- group. Livemode remains impossible via the groups/children constraints
-- and the explicit p_livemode refusal.
create function soldkicks_phase12_order_groups.phase12_order_group_apply_outcome(
  p_group_id uuid,
  p_child_key text,
  p_seller_id uuid,
  p_outcome text,
  p_provider_event_id text,
  p_checkout_session_id text,
  p_payment_intent_id text,
  p_charge_id text,
  p_livemode boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_now timestamptz := clock_timestamp();
  v_group soldkicks_phase12_order_groups.groups%rowtype;
  v_child soldkicks_phase12_order_groups.children%rowtype;
  v_applied boolean := false;
  v_duplicate boolean := false;
  v_reconciliation boolean := false;
  v_event_outcome text := p_outcome;
begin
  if p_livemode is distinct from false then
    raise exception 'order_group_live_not_authorized';
  end if;
  if p_outcome not in ('paying', 'paid', 'failed', 'expired', 'cancelled',
                       'reconciliation_required') then
    raise exception 'order_group_invalid_outcome';
  end if;
  if p_child_key <> p_group_id::text || ':' || p_seller_id::text then
    raise exception 'order_group_child_mismatch';
  end if;

  select * into v_group from soldkicks_phase12_order_groups.groups g
   where g.id = p_group_id for update;
  if not found then
    raise exception 'order_group_unknown_group';
  end if;
  select * into v_child from soldkicks_phase12_order_groups.children c
   where c.group_id = p_group_id and c.seller_id = p_seller_id for update;
  if not found then
    raise exception 'order_group_unknown_child';
  end if;

  if p_provider_event_id is not null and exists (
    select 1 from soldkicks_phase12_order_groups.events e
    where e.provider_event_id = p_provider_event_id
  ) then
    return jsonb_build_object(
      'group_id', p_group_id, 'applied', false, 'duplicate', true,
      'needs_reconciliation', false, 'livemode', false, 'state', v_group.state);
  end if;

  if p_outcome = 'reconciliation_required' then
    v_reconciliation := true;
  elsif v_child.status = p_outcome then
    v_duplicate := true;
  elsif v_child.status = 'paid' then
    v_duplicate := (p_outcome = 'paid');
  elsif p_outcome = 'paid' and (
      v_child.status in ('expired', 'cancelled', 'blocked_ny')
      or v_group.expires_at <= v_now) then
    v_reconciliation := true;
    v_event_outcome := 'reconciliation_required';
  elsif v_child.status in ('expired', 'cancelled', 'blocked_ny') then
    v_duplicate := true;
  else
    v_applied := true;
    update soldkicks_phase12_order_groups.children c
       set status = p_outcome,
           paid_at = case when p_outcome = 'paid' then v_now else c.paid_at end,
           checkout_session_id = coalesce(c.checkout_session_id, p_checkout_session_id),
           payment_intent_id = coalesce(c.payment_intent_id, p_payment_intent_id),
           charge_id = coalesce(c.charge_id, p_charge_id)
     where c.id = v_child.id;
    update soldkicks_phase12_order_groups.items i
       set reservation_status = p_outcome
     where i.child_id = v_child.id;
    update soldkicks_phase12_order_groups.groups g
       set state = soldkicks_phase12_order_groups.derive_state(p_group_id)
     where g.id = p_group_id
     returning g.state into v_group.state;
  end if;

  insert into soldkicks_phase12_order_groups.events (
    group_id, child_id, outcome, provider_event_id)
  values (p_group_id, v_child.id, v_event_outcome, p_provider_event_id);

  return jsonb_build_object(
    'group_id', p_group_id, 'applied', v_applied, 'duplicate', v_duplicate,
    'needs_reconciliation', v_reconciliation, 'livemode', false,
    'state', v_group.state);
end
$fn$;
revoke all on function soldkicks_phase12_order_groups.phase12_order_group_apply_outcome(
  uuid, text, uuid, text, text, text, text, text, boolean)
  from public, anon, authenticated, service_role;

commit;
