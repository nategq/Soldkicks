-- Phase12-C order-group checkout: review candidate only. NOT APPLIED.
-- Default-closed, test-mode only, no live money. Requires explicit owner
-- authorization, a rehearsal on a disposable database, and verified foreign
-- keys to the real buyer/seller/listing tables before any mount. This file
-- creates no orders, charges, sessions, or activation, and grants nothing.
--
-- Design (see docs/phase12-order-group-checkout.md and src/lib/order-group.mjs):
-- one group, one child order per seller, each child its own direct charge on
-- that seller's connected account with a per-child 7% application fee. The
-- buyer makes N separate payments; partial success is a stored, honest state.
begin;
set local lock_timeout = '700ms';
set local statement_timeout = '6s';

create schema soldkicks_phase12_order_groups;
revoke all on schema soldkicks_phase12_order_groups
  from public, anon, authenticated, service_role;

-- Singleton controls. intake_open defaults false and livemode can never be
-- enabled by flipping a column: the check constraint forbids it outright.
-- Opening intake at all is a separate, later, reviewed change.
create table soldkicks_phase12_order_groups.controls (
  singleton boolean primary key check (singleton),
  intake_open boolean not null default false,
  livemode_allowed boolean not null default false check (not livemode_allowed),
  max_children integer not null default 10 check (max_children between 1 and 10),
  max_items integer not null default 20 check (max_items between 1 and 20),
  reservation_ttl_seconds integer not null default 1800
    check (reservation_ttl_seconds between 300 and 3600),
  revision bigint not null default 0
);
insert into soldkicks_phase12_order_groups.controls (singleton) values (true);

create table soldkicks_phase12_order_groups.groups (
  id uuid primary key,
  buyer_id uuid not null,
  -- Group state is derived from children by derive_state(); the stored value
  -- is a cache that writers must recompute in the same transaction.
  state text not null default 'paying'
    check (state in ('paying', 'partially_paid', 'complete', 'expired', 'cancelled')),
  livemode boolean not null default false check (not livemode),
  currency text not null default 'usd' check (currency = 'usd'),
  child_count integer not null check (child_count between 1 and 10),
  payment_count integer not null check (payment_count between 0 and child_count),
  merchandise_cents integer not null check (merchandise_cents >= 50),
  fee_cents integer not null check (fee_cents >= 0),
  total_cents integer not null check (total_cents = merchandise_cents),
  -- The exact disclosure shown to the buyer before paying (N separate
  -- payments), pinned so support can prove what was promised.
  disclosure text not null check (char_length(disclosure) between 1 and 1000),
  ship_state text not null check (ship_state ~ '^[A-Z]{2}$' and ship_state <> 'NY'),
  ship_postal_code text not null check (
    ship_postal_code ~ '^\d{5}(-\d{4})?$'
    and ship_postal_code !~ '^(005\d{2}|1[0-4]\d{3}|06390)(-\d{4})?$'
  ),
  ship_country text not null default 'US' check (ship_country = 'US'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  check (expires_at > created_at),
  check (expires_at <= created_at + interval '3600 seconds')
);

-- One child per seller per group. Fee, total, NY verdict, and the
-- direct-charge shape are re-checked here so a buggy writer cannot store a
-- child the pure planner would have refused.
create table soldkicks_phase12_order_groups.children (
  id uuid primary key,
  group_id uuid not null references soldkicks_phase12_order_groups.groups (id),
  child_index integer not null check (child_index >= 0),
  seller_id uuid not null,
  destination text not null check (destination ~ '^acct_[A-Za-z0-9]+$'),
  status text not null default 'reserved'
    check (status in ('reserved', 'paying', 'paid', 'failed', 'expired', 'cancelled', 'blocked_ny')),
  merchandise_cents integer not null check (merchandise_cents between 50 and 99999999),
  shipping_cents integer not null default 0 check (shipping_cents = 0),
  tax_cents integer not null default 0 check (tax_cents = 0),
  total_cents integer not null check (total_cents = merchandise_cents),
  -- Per-child 7%, round-half-up, identical to orderGroupFeeCents().
  fee_cents integer not null
    check (fee_cents = floor((merchandise_cents * 7 + 50) / 100.0)::integer),
  fee_bps integer not null default 700 check (fee_bps = 700),
  -- Direct charge only: no transfer destination is ever stored.
  charge_type text not null default 'direct' check (charge_type = 'direct'),
  -- NY exclusion verdict stored per child, not inherited from the group.
  ny_excluded boolean not null default false,
  ny_exclusion_reason text,
  check (not ny_excluded or status = 'blocked_ny'),
  check (ny_excluded = (ny_exclusion_reason is not null)),
  -- Deterministic per-child idempotency key from the planner digest.
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  idempotency_key text not null unique
    check (idempotency_key = 'soldkicks-order-group-v1:' || digest),
  -- Provider evidence, filled only from signature-verified webhooks in a
  -- later integration. Test-mode prefixes only while livemode is forbidden.
  checkout_session_id text unique check (
    checkout_session_id is null or checkout_session_id ~ '^cs_test_[A-Za-z0-9]+$'),
  payment_intent_id text unique check (
    payment_intent_id is null or payment_intent_id ~ '^pi_[A-Za-z0-9]+$'),
  charge_id text unique check (
    charge_id is null or charge_id ~ '^ch_[A-Za-z0-9]+$'),
  paid_at timestamptz,
  check (status <> 'paid' or paid_at is not null),
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (group_id, seller_id),
  unique (group_id, child_index)
);

create table soldkicks_phase12_order_groups.items (
  group_id uuid not null references soldkicks_phase12_order_groups.groups (id),
  child_id uuid not null references soldkicks_phase12_order_groups.children (id),
  listing_id uuid not null,
  quantity integer not null check (quantity between 1 and 10000),
  unit_price_cents integer not null check (unit_price_cents >= 50),
  line_cents integer not null check (line_cents = unit_price_cents * quantity),
  -- Denormalized from the child so the active-reservation index below can
  -- fence a listing without a join. Writers update it with the child.
  reservation_status text not null default 'reserved'
    check (reservation_status in ('reserved', 'paying', 'paid', 'failed', 'expired', 'cancelled', 'blocked_ny')),
  primary key (group_id, listing_id)
);

-- A listing can be actively reserved by at most one group child at a time.
-- Terminal rows (expired/cancelled/blocked) release the listing; a paid row
-- keeps fencing it forever. Failed stays fenced until expiry/cancel so a
-- retry cannot race another buyer for the same pair.
create unique index phase12_order_group_active_listing
  on soldkicks_phase12_order_groups.items (listing_id)
  where reservation_status in ('reserved', 'paying', 'failed', 'paid');

create index phase12_order_group_children_group
  on soldkicks_phase12_order_groups.children (group_id, child_index);
create index phase12_order_group_groups_expiry
  on soldkicks_phase12_order_groups.groups (expires_at)
  where state in ('paying', 'partially_paid');

-- Append-only outcome log: webhook replays and late 'paid' outcomes land
-- here (flagged for reconciliation) instead of mutating a terminal child.
create table soldkicks_phase12_order_groups.events (
  id bigint generated always as identity primary key,
  group_id uuid not null references soldkicks_phase12_order_groups.groups (id),
  child_id uuid references soldkicks_phase12_order_groups.children (id),
  outcome text not null
    check (outcome in ('paying', 'paid', 'failed', 'expired', 'cancelled', 'reconciliation_required')),
  provider_event_id text unique check (
    provider_event_id is null or provider_event_id ~ '^evt_[A-Za-z0-9]+$'),
  recorded_at timestamptz not null default clock_timestamp()
);

alter table soldkicks_phase12_order_groups.controls enable row level security;
alter table soldkicks_phase12_order_groups.groups enable row level security;
alter table soldkicks_phase12_order_groups.children enable row level security;
alter table soldkicks_phase12_order_groups.items enable row level security;
alter table soldkicks_phase12_order_groups.events enable row level security;
revoke all on all tables in schema soldkicks_phase12_order_groups
  from public, anon, authenticated, service_role;

-- Mirror of deriveOrderGroupState() in src/lib/order-group.mjs. Keep the two
-- in lockstep; the pure-logic tests are the specification.
create function soldkicks_phase12_order_groups.derive_state(p_group uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $fn$
  select case
    when count(*) filter (where c.status = 'paid') = count(*) then 'complete'
    when count(*) filter (where c.status = 'paid') > 0 then 'partially_paid'
    when count(*) filter (where c.status in ('reserved', 'paying', 'failed')) = 0
         and count(*) filter (where c.status = 'cancelled') > 0
         and count(*) filter (where c.status = 'expired') = 0 then 'cancelled'
    when count(*) filter (where c.status in ('reserved', 'paying', 'failed')) = 0
      then 'expired'
    when g.expires_at <= clock_timestamp()
         and count(*) filter (where c.status = 'paying') = 0 then 'expired'
    else 'paying'
  end
  from soldkicks_phase12_order_groups.groups g
  join soldkicks_phase12_order_groups.children c on c.group_id = g.id
  where g.id = p_group
  group by g.id, g.expires_at
$fn$;
revoke all on function soldkicks_phase12_order_groups.derive_state(uuid)
  from public, anon, authenticated, service_role;

-- No grants are issued by this candidate. A later integration must add, in
-- its own reviewed change: foreign keys to the real buyer/seller/listing
-- tables, a reservation RPC that checks controls.intake_open and locks
-- listings in a documented order, signature-verified webhook writers, and
-- service_role execute grants for exactly those RPCs. Until then every
-- table above is unreachable from the application, which is the point.
commit;
