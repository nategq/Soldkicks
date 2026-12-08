-- Synthetic schema compatibility fixture, reconstructed from the exact locally
-- observed 739ccdf/de9d292 claims table after the cloud runner disk was reset.
-- Tests this additive module only; never install this fixture anywhere hosted.
create role anon;
create role authenticated;
create role service_role;
create schema soldkicks_auction_direct;
revoke all on schema soldkicks_auction_direct from public,anon,authenticated,service_role;
create table soldkicks_auction_direct.claims(
  round_id uuid primary key, bid_id uuid not null unique, claim_key uuid not null unique,
  consent_id uuid not null, buyer_id uuid not null, seller_id uuid not null,
  seller_account text not null, amount_cents integer not null,
  fee_cents integer generated always as ((amount_cents * 7 + 50) / 100) stored,
  stripe_intent text unique, state text not null default 'reserved',
  closed_at timestamptz, terminal_event text unique
);
