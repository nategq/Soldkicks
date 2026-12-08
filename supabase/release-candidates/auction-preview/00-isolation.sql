-- Manual gate: verify the runner is connected to the dedicated Sandbox DB out
-- of band before setting this session-local flag. No live or legacy tables
-- will be mutated. Never set this flag on production.
do $install$
begin
 if current_setting('soldkicks.preview_install_scope',true)
      is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:auction-preview-v1'
   then raise exception 'Not an approved SoldKicks auction Sandbox install'; end if;
 if to_regnamespace('soldkicks_auction_direct') is not null
   then raise exception 'Production-oriented auction schema is present; use a separate Sandbox'; end if;
end;
$install$;
create schema soldkicks_auction_preview;
revoke all on schema soldkicks_auction_preview from public,anon,authenticated,service_role;

create table soldkicks_auction_preview.scope(
 singleton boolean primary key check(singleton),
 database_ref text not null check(database_ref='uorfkmptxsgwdkezacyc'),
 platform text not null check(platform='acct_1UhOA1LgC2aFSiLC'),
 seller_account text not null check(seller_account='acct_1Ujk8ALgC2nAxcaz'),
 host uuid not null check(host='19ea7346-52ca-45c4-a575-f898fd04ed5d'),
 buyers uuid[] not null check(buyers=array['52bb1f3f-4ef0-4a66-b61b-4d6bd25af9f6'::uuid,'deb90c8b-3014-4108-b941-81fa6ed8f476'::uuid]),
 livemode boolean not null check(not livemode)
);
insert into soldkicks_auction_preview.scope values(true,'uorfkmptxsgwdkezacyc','acct_1UhOA1LgC2aFSiLC',
 'acct_1Ujk8ALgC2nAxcaz','19ea7346-52ca-45c4-a575-f898fd04ed5d',
 array['52bb1f3f-4ef0-4a66-b61b-4d6bd25af9f6'::uuid,'deb90c8b-3014-4108-b941-81fa6ed8f476'::uuid],false);
create function soldkicks_auction_preview.scope_immutable() returns trigger
language plpgsql set search_path='' as $scope$
begin raise exception 'Immutable SoldKicks Preview scope'; end;
$scope$;
create trigger scope_immutable before update or delete on soldkicks_auction_preview.scope
 for each row execute function soldkicks_auction_preview.scope_immutable();
create table soldkicks_auction_preview.marketplace_profiles(id uuid primary key,stripe_account_id text check(stripe_account_id is null),
 restricted boolean not null default false,
 check(id in ('19ea7346-52ca-45c4-a575-f898fd04ed5d','52bb1f3f-4ef0-4a66-b61b-4d6bd25af9f6','deb90c8b-3014-4108-b941-81fa6ed8f476')));
insert into soldkicks_auction_preview.marketplace_profiles(id)
 select host from soldkicks_auction_preview.scope union all select unnest(buyers) from soldkicks_auction_preview.scope;
create table soldkicks_auction_preview.soldkicks_live_direct_seller_pilot(
 profile_id uuid primary key references soldkicks_auction_preview.marketplace_profiles(id) check(profile_id='19ea7346-52ca-45c4-a575-f898fd04ed5d'),
 consent_version text not null check(consent_version='soldkicks-live-direct-onboarding-v1'),consent_at timestamptz not null default clock_timestamp(),
 stripe_account_id text not null check(stripe_account_id='acct_1Ujk8ALgC2nAxcaz')
);
insert into soldkicks_auction_preview.soldkicks_live_direct_seller_pilot(profile_id,consent_version,stripe_account_id)
 select host,'soldkicks-live-direct-onboarding-v1',seller_account from soldkicks_auction_preview.scope;
create table soldkicks_auction_preview.live_streams(id uuid primary key,seller_id uuid not null check(seller_id='19ea7346-52ca-45c4-a575-f898fd04ed5d'),
 status text not null check(status in('preparing','live','ended')),pinned_listing_id uuid,moderation_ended_at timestamptz);
create table soldkicks_auction_preview.sneaker_listings(id uuid primary key,seller_id uuid not null check(seller_id='19ea7346-52ca-45c4-a575-f898fd04ed5d'),
 listing_type text not null check(listing_type='live_auction'),status text not null, stream_id uuid,
 is_official bool not null default false check(not is_official),is_dropship bool not null default false check(not is_dropship),
 product_category text not null default 'sneakers',moderated_at timestamptz,live_moderated_at timestamptz,photo_urls text[],
 ends_at timestamptz,live_round_started_at timestamptz,live_auto_payment bool not null default false check(not live_auto_payment),
 price_cents int,model_name text,brand text,us_size numeric,size_system text,high_bid_cents int,high_bidder_id uuid);
create table soldkicks_auction_preview.orders(id uuid primary key default gen_random_uuid(), listing_id uuid,
 buyer_id uuid not null,seller_id uuid not null,amount_cents int,fee_cents int,stripe_account_id text,payment_livemode bool not null check(not payment_livemode),
 checkout_expires_at timestamptz,status text,shipping jsonb,checkout_buyer_name text,is_official bool not null check(not is_official),
 is_dropship bool not null check(not is_dropship),stripe_payment_intent_id text,stripe_session_id text,
 sneaker_title text,sneaker_size numeric,sneaker_size_system text,sneaker_photo text);
create table soldkicks_auction_preview.bids(id uuid primary key,listing_id uuid);
create table soldkicks_auction_preview.live_bid_holds(id uuid primary key,listing_id uuid,released_at timestamptz);
create table soldkicks_auction_preview.claims(
 round_id uuid primary key,bid_id uuid not null unique,claim_key uuid not null unique,consent_id uuid not null,
 buyer_id uuid not null references soldkicks_auction_preview.marketplace_profiles(id),
 seller_id uuid not null check(seller_id='19ea7346-52ca-45c4-a575-f898fd04ed5d'),
 seller_account text not null check(seller_account='acct_1Ujk8ALgC2nAxcaz'),amount_cents int not null,
 fee_cents int generated always as ((amount_cents*7+50)/100) stored,stripe_intent text unique,
 state text not null default 'reserved',closed_at timestamptz,terminal_event text unique);
create function soldkicks_auction_preview.marketplace_account_is_banned(uuid) returns boolean
 language sql stable set search_path='' as $f$ select coalesce((select restricted from soldkicks_auction_preview.marketplace_profiles where id=$1),true) $f$;
create function soldkicks_auction_preview.marketplace_user_trade_restricted(uuid) returns boolean
 language sql stable set search_path='' as $f$ select soldkicks_auction_preview.marketplace_account_is_banned($1) $f$;
create function soldkicks_auction_preview.ensure_marketplace_live_access(uuid) returns void
 language plpgsql stable set search_path='' as $f$ begin
 if soldkicks_auction_preview.marketplace_account_is_banned($1) then raise exception 'Restricted fixture'; end if; end; $f$;
do $rls$
declare n text;
begin
 for n in select tablename from pg_tables where schemaname='soldkicks_auction_preview' loop
  execute format('alter table soldkicks_auction_preview.%I enable row level security',n);
 end loop;
end;
$rls$;
revoke all on all tables in schema soldkicks_auction_preview from public,anon,authenticated,service_role;
