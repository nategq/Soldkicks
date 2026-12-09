-- Disposable Preview-only browser login latch.
begin;
do $guard$ begin
 if current_setting('soldkicks.pr155_buyer_auth_install_scope',true)
  is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:buyer-auth-check-v1'
  or to_regnamespace('soldkicks_auction_direct') is not null
  or not exists(select 1 from soldkicks_auction_multi_test.scope where singleton
    and database_ref='uorfkmptxsgwdkezacyc' and platform='acct_1UhOA1LgC2aFSiLC' and not livemode)
 then raise exception 'Buyer login latch is Sandbox only'; end if;
end $guard$;
create table soldkicks_auction_multi_test.buyer_browser_login_use(
  preview_origin text not null,
  slot text not null check(slot in ('a','b')),
  operator_hash text not null check(operator_hash~'^[a-f0-9]{64}$'),
  used_at timestamptz not null default clock_timestamp(),
  primary key(preview_origin,slot),
  unique(operator_hash,slot)
);
alter table soldkicks_auction_multi_test.buyer_browser_login_use enable row level security;
revoke all on soldkicks_auction_multi_test.buyer_browser_login_use from public,anon,authenticated,service_role;
create function public.soldkicks_auction_multi_test_claim_buyer_browser_login(p_origin text,p_platform text,p_hash text,p_slot text)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 if p_hash is null or p_hash!~'^[a-f0-9]{64}$' or p_slot is null or p_slot not in ('a','b') or
   public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin)->>'state' is distinct from 'sandbox_verified'
 then return false; end if;
 insert into soldkicks_auction_multi_test.buyer_browser_login_use(preview_origin,slot,operator_hash)
 values(p_origin,p_slot,p_hash) on conflict do nothing;
 return found;
end $f$;
revoke all on function public.soldkicks_auction_multi_test_claim_buyer_browser_login(text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_test_claim_buyer_browser_login(text,text,text,text) to service_role;
commit;
