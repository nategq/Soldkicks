-- Only on independently verified uorfkmptxsgwdkezacyc, via trusted SQL runner.
-- No old Sandbox fixture, canonical production namespace, or public tables touched.
do $install$
begin
 if current_setting('soldkicks.multi_seller_sandbox_install_scope',true)
      is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:multi-seller-auctions-v1'
   or coalesce(current_setting('soldkicks.multi_seller_sandbox_origin',true),'')!~'^https://[a-z0-9-]+[.]vercel[.]app$'
   or to_regnamespace('soldkicks_auction_direct') is not null
   then raise exception 'Not an approved separate SoldKicks auction Sandbox install'; end if;
end;
$install$;
create schema soldkicks_auction_multi_test;
revoke all on schema soldkicks_auction_multi_test from public,anon,authenticated,service_role;

create table soldkicks_auction_multi_test.scope(
 singleton boolean primary key check(singleton),
 database_ref text not null check(database_ref='uorfkmptxsgwdkezacyc'),
 platform text not null check(platform='acct_1UhOA1LgC2aFSiLC'),
 origin text not null check(origin~'^https://[a-z0-9-]+[.]vercel[.]app$'),
 livemode boolean not null check(not livemode)
);
insert into soldkicks_auction_multi_test.scope values(true,'uorfkmptxsgwdkezacyc','acct_1UhOA1LgC2aFSiLC',
 current_setting('soldkicks.multi_seller_sandbox_origin'),false);
create function soldkicks_auction_multi_test.scope_immutable() returns trigger
language plpgsql set search_path='' as $scope$
begin raise exception 'Immutable SoldKicks multi-seller Sandbox scope'; end;
$scope$;
create trigger scope_immutable before update or delete on soldkicks_auction_multi_test.scope
 for each row execute function soldkicks_auction_multi_test.scope_immutable();
create table soldkicks_auction_multi_test.marketplace_profiles(id uuid primary key,stripe_account_id text check(stripe_account_id is null),
 restricted boolean not null default false);
create table soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot(
 profile_id uuid primary key references soldkicks_auction_multi_test.marketplace_profiles(id),
 consent_version text not null check(consent_version='soldkicks-live-direct-onboarding-v1'),consent_at timestamptz not null default clock_timestamp(),
 stripe_account_id text not null unique check(stripe_account_id~'^acct_[A-Za-z0-9]{4,120}$'
   and stripe_account_id not in ('acct_1UhWcfL3kS8Xmdg8','acct_1Uk6uMQ6vSdwFPCm','acct_1UhOA1LgC2aFSiLC','acct_1UhZiHLXC9a8QD9m')
   and (stripe_account_id<>'acct_1Ujk8ALgC2nAxcaz' or profile_id='19ea7346-52ca-45c4-a575-f898fd04ed5d')
   and (stripe_account_id<>'acct_1UkZ7LLgC2TriSn5' or profile_id='896d353c-2422-4a5e-9f5e-a4e276fc514b')),
 unique(profile_id,stripe_account_id)
);
-- Private, append-only proof for approved pre-existing Sandbox pair.
-- Service role can call the attestor, but cannot seed or mutate these tables.
create table soldkicks_auction_multi_test.historical_seller_attestation(
 profile_id uuid primary key,
 account_id text not null unique,
 check((profile_id='19ea7346-52ca-45c4-a575-f898fd04ed5d' and account_id='acct_1Ujk8ALgC2nAxcaz')
    or (profile_id='896d353c-2422-4a5e-9f5e-a4e276fc514b' and account_id='acct_1UkZ7LLgC2TriSn5')),
 attested_at timestamptz not null default clock_timestamp()
);
create function soldkicks_auction_multi_test.guard_historical_seller() returns trigger
language plpgsql set search_path='' as $f$
begin
 if tg_op<>'INSERT' then
  if old.stripe_account_id in ('acct_1Ujk8ALgC2nAxcaz','acct_1UkZ7LLgC2TriSn5') or old.profile_id in ('19ea7346-52ca-45c4-a575-f898fd04ed5d','896d353c-2422-4a5e-9f5e-a4e276fc514b')
  then raise exception 'Historical Sandbox seller is immutable'; end if;
  if tg_op='DELETE' then return old; end if;
 end if;
 if new.profile_id in ('19ea7346-52ca-45c4-a575-f898fd04ed5d','896d353c-2422-4a5e-9f5e-a4e276fc514b') then
  if not exists(select 1 from soldkicks_auction_multi_test.historical_seller_attestation a
   where a.profile_id=new.profile_id and a.account_id=new.stripe_account_id)
  then raise exception 'Historical Sandbox seller requires attestation'; end if;
 end if;
 return new;
end;
$f$;
create trigger sandbox_historical_seller before insert or update or delete
 on soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot
 for each row execute function soldkicks_auction_multi_test.guard_historical_seller();

create function public.soldkicks_auction_multi_test_attest_historical_seller(
 p_actor uuid,p_account text,p_platform text,p_origin text,p_provider_profile uuid,p_provider_mode text
) returns boolean language plpgsql security definer set search_path='' as $f$
declare evidence jsonb;
begin
 if not coalesce((p_actor='19ea7346-52ca-45c4-a575-f898fd04ed5d' and p_account='acct_1Ujk8ALgC2nAxcaz')
  or (p_actor='896d353c-2422-4a5e-9f5e-a4e276fc514b' and p_account='acct_1UkZ7LLgC2TriSn5'),false)
   or p_provider_profile is distinct from p_actor
   or p_provider_mode is distinct from 'test'
   or not exists(select 1 from soldkicks_auction_multi_test.scope s where not s.livemode
     and s.platform=p_platform and s.origin=p_origin and s.database_ref='uorfkmptxsgwdkezacyc')
 then return false; end if;
 -- Re-read canonical Sandbox Auth/profile binding and its isolated enrollment
 -- gate at write time. The runtime must attest Stripe before calling this RPC.
 evidence:=public.soldkicks_auction_preview_read_multi_seller_enrollment(p_actor);
 if evidence->>'state' is distinct from 'existing_test_binding'
   or evidence->>'sellerId' is distinct from p_actor::text
   or evidence->>'accountId' is distinct from p_account then return false; end if;
 if exists(select 1 from soldkicks_auction_multi_test.marketplace_profiles p where p.id=p_actor and p.restricted)
 then return false; end if;
 insert into soldkicks_auction_multi_test.marketplace_profiles(id) values(p_actor) on conflict(id) do nothing;
 perform 1 from soldkicks_auction_multi_test.marketplace_profiles where id=p_actor and not restricted for update;
 if not found then return false; end if;
 insert into soldkicks_auction_multi_test.historical_seller_attestation(profile_id,account_id)
  values(p_actor,p_account) on conflict(profile_id) do nothing;
 insert into soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot(profile_id,consent_version,stripe_account_id)
  values(p_actor,'soldkicks-live-direct-onboarding-v1',p_account) on conflict(profile_id) do nothing;
 return exists(select 1 from soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot p
   where p.profile_id=p_actor and p.stripe_account_id=p_account);
end;
$f$;
revoke all on function public.soldkicks_auction_multi_test_attest_historical_seller(uuid,text,text,text,uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_test_attest_historical_seller(uuid,text,text,text,uuid,text) to service_role;
create table soldkicks_auction_multi_test.live_streams(id uuid primary key,seller_id uuid not null references soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot(profile_id),
 status text not null check(status in('preparing','live','ended')),pinned_listing_id uuid,moderation_ended_at timestamptz);
create table soldkicks_auction_multi_test.sneaker_listings(id uuid primary key,seller_id uuid not null references soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot(profile_id),
 listing_type text not null check(listing_type='live_auction'),status text not null, stream_id uuid,
 is_official bool not null default false check(not is_official),is_dropship bool not null default false check(not is_dropship),
 product_category text not null default 'sneakers',moderated_at timestamptz,live_moderated_at timestamptz,photo_urls text[],
 ends_at timestamptz,live_round_started_at timestamptz,live_auto_payment bool not null default false check(not live_auto_payment),
 price_cents int,model_name text,brand text,us_size numeric,size_system text,high_bid_cents int,high_bidder_id uuid);
create table soldkicks_auction_multi_test.orders(id uuid primary key default gen_random_uuid(), listing_id uuid,
 buyer_id uuid not null,seller_id uuid not null,amount_cents int,fee_cents int,stripe_account_id text,payment_livemode bool not null check(not payment_livemode),
 checkout_expires_at timestamptz,status text,shipping jsonb,checkout_buyer_name text,is_official bool not null check(not is_official),
 is_dropship bool not null check(not is_dropship),stripe_payment_intent_id text,stripe_session_id text,
 sneaker_title text,sneaker_size numeric,sneaker_size_system text,sneaker_photo text);
create table soldkicks_auction_multi_test.bids(id uuid primary key,listing_id uuid);
create table soldkicks_auction_multi_test.live_bid_holds(id uuid primary key,listing_id uuid,released_at timestamptz);
create table soldkicks_auction_multi_test.claims(
 round_id uuid primary key,bid_id uuid not null unique,claim_key uuid not null unique,consent_id uuid not null,
 buyer_id uuid not null references soldkicks_auction_multi_test.marketplace_profiles(id),
 seller_id uuid not null references soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot(profile_id),
 seller_account text not null,amount_cents int not null,
 fee_cents int generated always as ((amount_cents*7+50)/100) stored,stripe_intent text unique,
 state text not null default 'reserved' check(state in ('reserved','charging')),
 unique(round_id,buyer_id),
 check(seller_id<>buyer_id),
 foreign key(seller_id,seller_account) references soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot(profile_id,stripe_account_id));
create function soldkicks_auction_multi_test.marketplace_account_is_banned(uuid) returns boolean
 language sql stable set search_path='' as $f$ select coalesce((select restricted from soldkicks_auction_multi_test.marketplace_profiles where id=$1),true) $f$;
create function soldkicks_auction_multi_test.marketplace_user_trade_restricted(uuid) returns boolean
 language sql stable set search_path='' as $f$ select soldkicks_auction_multi_test.marketplace_account_is_banned($1) $f$;
create function soldkicks_auction_multi_test.ensure_marketplace_live_access(uuid) returns void
 language plpgsql stable set search_path='' as $f$ begin
 if soldkicks_auction_multi_test.marketplace_account_is_banned($1) then raise exception 'Restricted fixture'; end if; end; $f$;
create function soldkicks_auction_multi_test.marketplace_listing_allows_new_trade(p_listing uuid,p_buyer uuid)
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from soldkicks_auction_multi_test.sneaker_listings l
   where l.id=p_listing and l.moderated_at is null and l.live_moderated_at is null
   and not soldkicks_auction_multi_test.marketplace_account_is_banned(l.seller_id)
   and not soldkicks_auction_multi_test.marketplace_account_is_banned(p_buyer))
$f$;

create function soldkicks_auction_multi_test.freeze_claim()
returns trigger language plpgsql set search_path='' as $f$
begin
 if tg_op='DELETE' then raise exception 'Retain the Sandbox winner record'; end if;
 if old.state<>'reserved' or old.stripe_intent is not null or new.state<>'charging'
    or new.stripe_intent is null or new.stripe_intent!~'^pi_[A-Za-z0-9]{4,120}$'
    or row(old.round_id,old.claim_key,old.bid_id,old.consent_id,old.buyer_id,old.seller_id,old.seller_account,old.amount_cents)
      is distinct from row(new.round_id,new.claim_key,new.bid_id,new.consent_id,new.buyer_id,new.seller_id,new.seller_account,new.amount_cents)
 then raise exception 'Sandbox winner claim is immutable'; end if;
 return new;
end;
$f$;
create trigger sandbox_claim_freeze before update or delete on soldkicks_auction_multi_test.claims
 for each row execute function soldkicks_auction_multi_test.freeze_claim();
do $rls$
declare n text;
begin
 for n in select tablename from pg_tables where schemaname='soldkicks_auction_multi_test' loop
  execute format('alter table soldkicks_auction_multi_test.%I enable row level security',n);
 end loop;
end;
$rls$;
revoke all on all tables in schema soldkicks_auction_multi_test from public,anon,authenticated,service_role;
