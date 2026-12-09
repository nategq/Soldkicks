-- Isolated QA only. The existing room/round writer and settlement safeguards
-- are unchanged; stage receipts enforce one use per approved action.
begin;
do $guard$ begin
 if current_setting('soldkicks.pr155_timed_operator_install',true)
  is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:timed-operator-v1'
  or to_regnamespace('soldkicks_auction_direct') is not null
  or not exists(select 1 from soldkicks_auction_multi_test.scope where singleton
    and database_ref='uorfkmptxsgwdkezacyc' and platform='acct_1UhOA1LgC2aFSiLC' and not livemode)
 then raise exception 'Timed operator is Sandbox only'; end if;
end $guard$;
create table soldkicks_auction_multi_test.operator_stage_use(
 preview_origin text not null, stage text not null check(stage in ('bidding','settlement')),
 operator_hash text not null check(operator_hash~'^[a-f0-9]{64}$'),
 used_at timestamptz not null default clock_timestamp(),
 primary key(preview_origin,stage), unique(operator_hash,stage)
);
alter table soldkicks_auction_multi_test.operator_stage_use enable row level security;
revoke all on soldkicks_auction_multi_test.operator_stage_use from public,anon,authenticated,service_role;
create function public.soldkicks_auction_multi_test_claim_operator_stage(p_origin text,p_platform text,p_hash text,p_stage text)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 if p_hash is null or p_hash!~'^[a-f0-9]{64}$' or p_stage is null or p_stage not in ('bidding','settlement') or
   public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin)->>'state' is distinct from 'sandbox_verified'
 then return false; end if;
 if p_stage='settlement' and not exists(select 1 from soldkicks_auction_multi_test.operator_stage_use
   where preview_origin=p_origin and operator_hash=p_hash and stage='bidding') then return false; end if;
 insert into soldkicks_auction_multi_test.operator_stage_use(preview_origin,stage,operator_hash)
 values(p_origin,p_stage,p_hash) on conflict do nothing;
 return found;
end $f$;
create function public.soldkicks_auction_multi_test_operator_due_rounds(p_origin text,p_platform text)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_agg(jsonb_build_object('roomId',r.room_id,'roundId',r.round_id,'sellerId',r.seller_id,'closesAt',r.closes_at)
   order by r.room_id)
 from soldkicks_auction_multi_test.due_rounds r
 where public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin)->>'state'='sandbox_verified'
   and r.room_id in ('6d38f00d-5ad9-40ec-ab26-3c2ed398cd16','7bcd2afa-7e7f-42f5-a32e-6a91e2687446')
   and r.state in ('open','claimed') and r.closes_at<=statement_timestamp()
$f$;
revoke all on function public.soldkicks_auction_multi_test_claim_operator_stage(text,text,text,text),
 public.soldkicks_auction_multi_test_operator_due_rounds(text,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_test_claim_operator_stage(text,text,text,text),
 public.soldkicks_auction_multi_test_operator_due_rounds(text,text) to service_role;
commit;
