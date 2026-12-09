-- SANDBOX ONLY. Review the connection project ref independently before choosing
-- the install marker. No automatic installation, roster, imports, or writes to
-- any existing tables. Legacy Preview seller creation must be excluded for the
-- chosen test actors before an operator deliberately opens their reservation.
begin;
do $install$
begin
 if current_setting('soldkicks.open_seller_preview_install_scope',true)
      is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:open-seller-enrollment-v1'
   or to_regnamespace('soldkicks_auction_direct') is not null
   or exists(select 1 from public.marketplace_profiles where id='f15640dd-29a2-41d7-b095-53af68694072')
 then raise exception 'Not an isolated SoldKicks open seller Sandbox install'; end if;
end;
$install$;

create schema soldkicks_preview_open_seller;
revoke all on schema soldkicks_preview_open_seller from public,anon,authenticated,service_role;
create table soldkicks_preview_open_seller.roster(
 profile_id uuid primary key references public.marketplace_profiles(id),
 enabled boolean not null default false,
 creation_approved boolean not null default false,
 provider_inventory_checked_at timestamptz,
 check(not creation_approved or provider_inventory_checked_at is not null)
);
create table soldkicks_preview_open_seller.enrollments(
 seller_id uuid primary key references soldkicks_preview_open_seller.roster(profile_id),
 request_key uuid not null unique default gen_random_uuid(),
 reserved_at timestamptz not null default clock_timestamp(),
 consent_version text not null check(consent_version='soldkicks_live_direct_marketplace_v1'),
 account_id text unique check(account_id ~ '^acct_[a-zA-Z0-9]{4,120}$'
  and account_id not in ('acct_1UhOA1LgC2aFSiLC','acct_1UhWcfL3kS8Xmdg8','acct_1Ujk8ALgC2nAxcaz','acct_1Uk6uMQ6vSdwFPCm','acct_1UhZiHLXC9a8QD9m','acct_1UkZ7LLgC2TriSn5')),
 bound_at timestamptz,
 check((account_id is null)=(bound_at is null))
);
alter table soldkicks_preview_open_seller.roster enable row level security;
alter table soldkicks_preview_open_seller.enrollments enable row level security;
revoke all on all tables in schema soldkicks_preview_open_seller from public,anon,authenticated,service_role;

create function soldkicks_preview_open_seller.actor_allowed(p_actor uuid)
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from soldkicks_preview_open_seller.roster r
   join auth.users u on u.id=r.profile_id
   where r.profile_id=p_actor and r.enabled
     and r.profile_id not in ('f15640dd-29a2-41d7-b095-53af68694072','9ed2292f-23c8-45e7-befd-1af15b9d43f6') and u.email_confirmed_at is not null and not u.is_anonymous
     and public.marketplace_account_is_banned(r.profile_id) is false
     and public.marketplace_user_trade_restricted(r.profile_id) is false)
$f$;

-- Dedicated existing test fixtures only: no writes to legacy identities.
create function soldkicks_preview_open_seller.existing_fixture(p_actor uuid)
returns jsonb language sql stable set search_path='' as $f$
 select jsonb_build_object('sellerId',p.id,'state','existing_test_binding','accountId',d.account_id)
 from (values ('19ea7346-52ca-45c4-a575-f898fd04ed5d'::uuid,'acct_1Ujk8ALgC2nAxcaz'),
              ('896d353c-2422-4a5e-9f5e-a4e276fc514b'::uuid,'acct_1UkZ7LLgC2TriSn5')) d(profile_id,account_id)
 join public.marketplace_profiles p on p.id=d.profile_id join auth.users u on u.id=p.id
 where p.id=p_actor and p.stripe_account_id is null
   and ((p.id='19ea7346-52ca-45c4-a575-f898fd04ed5d' and p.stripe_preview_account_id=d.account_id
      and lower(u.email)='nategq+soldkicks-preview-host@gmail.com')
    or (p.id='896d353c-2422-4a5e-9f5e-a4e276fc514b' and p.stripe_preview_account_id is null))
   and not exists(select 1 from public.marketplace_profiles other where other.id<>p.id
     and (other.stripe_preview_account_id=d.account_id or other.stripe_account_id=d.account_id))
   and not exists(select 1 from public.sneaker_listings l where l.seller_id=p.id and l.is_official is true)
   and not exists(select 1 from soldkicks_preview_open_seller.enrollments e where e.seller_id=p.id)
$f$;

-- Never expose an existing account identity as a self-service adoption option.
create function soldkicks_preview_open_seller.has_unowned_connection(p_actor uuid)
returns boolean language plpgsql stable set search_path='' as $f$
declare found_account boolean;
begin
 if exists(select 1 from public.marketplace_profiles p where p.id=p_actor and
   (p.stripe_account_id is not null or p.stripe_preview_account_id is not null))
   or exists(select 1 from public.sneaker_listings l where l.seller_id=p_actor and l.is_official is true)
 then return true; end if;
 if to_regclass('public.soldkicks_live_direct_seller_pilot') is not null then
   execute 'select exists(select 1 from public.soldkicks_live_direct_seller_pilot where profile_id=$1)' into found_account using p_actor;
   if found_account then return true; end if;
 end if;
 return false;
end;
$f$;

create function soldkicks_preview_open_seller.project(p_row soldkicks_preview_open_seller.enrollments)
returns jsonb language sql stable set search_path='' as $f$
 select jsonb_build_object('sellerId',p_row.seller_id,'requestKey',p_row.request_key,
   'state',case when p_row.account_id is not null then 'bound'
                when p_row.reserved_at<=statement_timestamp()-interval '30 min' then 'reservation_review' else 'reserved' end,
   'accountId',p_row.account_id,'reservedAt',p_row.reserved_at)
$f$;

create function public.soldkicks_auction_preview_read_multi_seller_enrollment(p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $f$
declare e soldkicks_preview_open_seller.enrollments%rowtype; fixture jsonb;
begin
 if not soldkicks_preview_open_seller.actor_allowed(p_actor) then return null; end if;
 fixture:=soldkicks_preview_open_seller.existing_fixture(p_actor);
 if fixture is not null then return fixture; end if;
 if soldkicks_preview_open_seller.has_unowned_connection(p_actor) then
   return jsonb_build_object('sellerId',p_actor,'state','existing_connection_review');
 end if;
 select * into e from soldkicks_preview_open_seller.enrollments where seller_id=p_actor;
 if found then return soldkicks_preview_open_seller.project(e); end if;
 if not exists(select 1 from soldkicks_preview_open_seller.roster where profile_id=p_actor and creation_approved
       and provider_inventory_checked_at between statement_timestamp()-interval '30 min' and statement_timestamp())
 then return jsonb_build_object('sellerId',p_actor,'state','reservation_review'); end if;
 return jsonb_build_object('sellerId',p_actor,'state','not_enrolled');
end;
$f$;

create function public.soldkicks_auction_preview_reserve_multi_seller(p_actor uuid,p_consent text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare e soldkicks_preview_open_seller.enrollments%rowtype; r soldkicks_preview_open_seller.roster%rowtype;
begin
 if p_consent is distinct from 'soldkicks_live_direct_marketplace_v1' then return null; end if;
 perform 1 from public.marketplace_profiles where id=p_actor for update;
 if not found then return null; end if;
 select * into r from soldkicks_preview_open_seller.roster where profile_id=p_actor for update;
 if not found or not soldkicks_preview_open_seller.actor_allowed(p_actor) then return null; end if;
 if p_actor in ('19ea7346-52ca-45c4-a575-f898fd04ed5d','896d353c-2422-4a5e-9f5e-a4e276fc514b') then
   return jsonb_build_object('sellerId',p_actor,'state','existing_connection_review');
 end if;
 if soldkicks_preview_open_seller.has_unowned_connection(p_actor) then
   return jsonb_build_object('sellerId',p_actor,'state','existing_connection_review');
 end if;
 select * into e from soldkicks_preview_open_seller.enrollments where seller_id=p_actor for update;
 if e.account_id is not null then return soldkicks_preview_open_seller.project(e); end if;
 if r.creation_approved is false or r.provider_inventory_checked_at is null
   or r.provider_inventory_checked_at not between clock_timestamp()-interval '30 min' and clock_timestamp() then
   return jsonb_build_object('sellerId',p_actor,'state','reservation_review');
 end if;
 if e.seller_id is null then
   insert into soldkicks_preview_open_seller.enrollments(seller_id,consent_version)
    values(p_actor,p_consent) returning * into e;
 end if;
 return soldkicks_preview_open_seller.project(e);
end;
$f$;

create function public.soldkicks_auction_preview_bind_multi_seller(p_actor uuid,p_request_key uuid,p_account text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare e soldkicks_preview_open_seller.enrollments%rowtype; r soldkicks_preview_open_seller.roster%rowtype;
begin
 if p_account is null or p_account !~ '^acct_[a-zA-Z0-9]{4,120}$' or
   p_account in ('acct_1UhOA1LgC2aFSiLC','acct_1UhWcfL3kS8Xmdg8','acct_1Ujk8ALgC2nAxcaz','acct_1Uk6uMQ6vSdwFPCm','acct_1UhZiHLXC9a8QD9m','acct_1UkZ7LLgC2TriSn5') then return false; end if;
 perform 1 from public.marketplace_profiles where id=p_actor for update;
 if not found then return false; end if;
 select * into r from soldkicks_preview_open_seller.roster where profile_id=p_actor for update;
 if not found or not soldkicks_preview_open_seller.actor_allowed(p_actor) or
   soldkicks_preview_open_seller.has_unowned_connection(p_actor) then return false; end if;
 select * into e from soldkicks_preview_open_seller.enrollments where seller_id=p_actor for update;
 if not found or e.request_key is distinct from p_request_key then return false; end if;
 if e.account_id is not null then return e.account_id=p_account; end if;
 if r.creation_approved is false or r.provider_inventory_checked_at is null
   or r.provider_inventory_checked_at not between clock_timestamp()-interval '30 min' and clock_timestamp()
   or clock_timestamp()>=e.reserved_at+interval '30 min' then return false; end if;
 update soldkicks_preview_open_seller.enrollments set account_id=p_account,bound_at=clock_timestamp() where seller_id=p_actor;
 return found;
exception when unique_violation then return false;
end;
$f$;
revoke all on all functions in schema soldkicks_preview_open_seller from public,anon,authenticated,service_role;
revoke all on function public.soldkicks_auction_preview_read_multi_seller_enrollment(uuid),
 public.soldkicks_auction_preview_reserve_multi_seller(uuid,text),public.soldkicks_auction_preview_bind_multi_seller(uuid,uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_preview_read_multi_seller_enrollment(uuid),
 public.soldkicks_auction_preview_reserve_multi_seller(uuid,text),public.soldkicks_auction_preview_bind_multi_seller(uuid,uuid,text)
 to service_role;
commit;
