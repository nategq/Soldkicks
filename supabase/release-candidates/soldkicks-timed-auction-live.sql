-- SoldKicks timed-auction live settlement — RELEASE CANDIDATE, NOT APPLIED.
-- Review candidate only. Requires explicit owner authorization, a verified
-- encrypted backup + isolated restore drill, and NY tax decision before a
-- live mount. Default-closed: controls row ships disabled; applying this
-- file alone does not open timed auctions, create charges, or change any
-- env gate (STOREFRONT_TIMED_AUCTIONS remains the app-side owner gate).
--
-- Design: generalizes storefront_preview_settlements into a livemode-aware
-- table. Winner-only direct charge on the seller Express account with
-- application_fee_amount = 700bps; non-winners never authorized/charged.
-- One-click restart is allowed only when every attempt is terminal
-- (expired/failed/canceled) and no successor listing exists.
begin;
set local lock_timeout = '700ms';
set local statement_timeout = '30s';

create schema if not exists soldkicks_timed_auctions;

create table if not exists soldkicks_timed_auctions.controls (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  max_open_auctions integer not null default 0 check (max_open_auctions >= 0),
  updated_at timestamptz not null default now()
);
insert into soldkicks_timed_auctions.controls (id) values (true)
  on conflict (id) do nothing;

create table if not exists soldkicks_timed_auctions.settlements (
  id uuid primary key,
  listing_id uuid not null,
  seller_id uuid not null,
  buyer_id uuid not null,
  ordinal smallint not null check (ordinal in (1, 2)),
  livemode boolean not null,
  amount_cents integer not null check (amount_cents between 50 and 99999999),
  fee_cents integer not null check (fee_cents >= 0),
  destination text not null check (destination ~ '^acct_[A-Za-z0-9]+$'),
  state text not null check (state in (
    'pending','attempting','paid','recovery_open','expired','failed','canceled')),
  stripe_intent_id text,
  stripe_intent_canceled_at timestamptz,
  recovery_session_id text,
  recovery_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (listing_id, ordinal),
  check (fee_cents = floor((amount_cents * 7 + 50) / 100))
);

create index if not exists timed_settlements_listing_idx
  on soldkicks_timed_auctions.settlements (listing_id);
create index if not exists timed_settlements_buyer_idx
  on soldkicks_timed_auctions.settlements (buyer_id);

alter table soldkicks_timed_auctions.controls enable row level security;
alter table soldkicks_timed_auctions.settlements enable row level security;
-- Service-role only: no policies for anon/authenticated. The app server is
-- the sole writer/reader; sellers see status through the app API.

revoke all on schema soldkicks_timed_auctions from public, anon, authenticated;
revoke all on all tables in schema soldkicks_timed_auctions from public, anon, authenticated;

commit;
