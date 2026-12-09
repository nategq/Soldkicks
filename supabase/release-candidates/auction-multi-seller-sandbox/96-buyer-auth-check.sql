-- Preview-only operator latch; never a production migration.
begin;
do $guard$
begin
 if current_setting('soldkicks.pr155_buyer_auth_install_scope',true)
   is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:buyer-auth-check-v1'
   or to_regnamespace('soldkicks_auction_direct') is not null
   or not exists(select 1 from soldkicks_auction_multi_test.scope where singleton
      and database_ref='uorfkmptxsgwdkezacyc' and platform='acct_1UhOA1LgC2aFSiLC' and not livemode)
 then raise exception 'Refusing buyer auth operator setup outside approved Sandbox'; end if;
end $guard$;
create table soldkicks_auction_multi_test.buyer_auth_operator_use(
 preview_origin text not null primary key,
 operator_hash text not null unique check(operator_hash~'^[a-f0-9]{64}$'),
 used_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_auction_multi_test.buyer_auth_operator_use enable row level security;
revoke all on soldkicks_auction_multi_test.buyer_auth_operator_use from public,anon,authenticated,service_role;
create function public.soldkicks_auction_multi_test_claim_buyer_auth_check(p_origin text,p_platform text,p_hash text)
returns boolean language plpgsql security definer set search_path='' as $check$
begin
 if p_hash is null or p_hash!~'^[a-f0-9]{64}$' or
   public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin)->>'state' is distinct from 'sandbox_verified' then
   return false;
 end if;
 insert into soldkicks_auction_multi_test.buyer_auth_operator_use(preview_origin,operator_hash)
 values(p_origin,p_hash) on conflict do nothing;
 return found;
end $check$;
revoke all on function public.soldkicks_auction_multi_test_claim_buyer_auth_check(text,text,text)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_test_claim_buyer_auth_check(text,text,text)
 to service_role;
commit;
