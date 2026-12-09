-- Independently verified exact Sandbox origin and two approved Sandbox merchant
-- mappings are required before the hosted adapter may reach any payment operation.
-- No seller, buyer, room or bid is seeded by this install.
alter table soldkicks_auction_multi_test.due_rounds
 add foreign key(seller_id,seller_account) references
 soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot(profile_id,stripe_account_id);
create function public.soldkicks_auction_multi_test_assert_scope(p_platform text,p_origin text)
returns jsonb language sql stable security definer set search_path='' as $attest$
 select jsonb_build_object('state','sandbox_verified','databaseRef',s.database_ref)
 from soldkicks_auction_multi_test.scope s
 where s.singleton and not s.livemode and s.platform=p_platform and s.origin=p_origin
  and to_regnamespace('soldkicks_auction_direct') is null
  and (select count(*) from soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot)=2
  and not exists(select 1 from soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot p
    where p.stripe_account_id in ('acct_1Ujk8ALgC2nAxcaz','acct_1UkZ7LLgC2TriSn5') and not exists(
     select 1 from soldkicks_auction_multi_test.historical_seller_attestation a
       where a.profile_id=p.profile_id and a.account_id=p.stripe_account_id))
  and exists(select 1 from pg_trigger
     where tgrelid='soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot'::regclass
       and tgname='sandbox_historical_seller' and tgenabled in ('O','A'))
  and exists(select 1 from pg_trigger
     where tgrelid='soldkicks_auction_multi_test.claims'::regclass and tgname='sandbox_claim_freeze' and tgenabled in ('O','A'))
  and exists(select 1 from pg_trigger
     where tgrelid='soldkicks_auction_multi_test.orders'::regclass and tgname='canonical_fence_legacy_order' and tgenabled in ('O','A'))
$attest$;

-- Grant only the already reviewed Sandbox settlement transport ports. Test
-- admission/consent/entry fixture calls remain owner-only until their own
-- hosted browser and provider scope is reviewed. Browser draft calls cannot open a clock.
-- Private tables stay private.
do $access$
declare f record;
begin
 for f in select p.oid::regprocedure as signature,p.proname from pg_proc p
  where p.pronamespace='public'::regnamespace and starts_with(p.proname,'soldkicks_auction_multi_test_') loop
   execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
   if replace(f.proname,'soldkicks_auction_multi_test_','') in (
    'assert_scope','attest_historical_seller','browser_actor','browser_draft','browser_payment_frame',
    'get_buyer_setup','reserve_buyer_setup','bind_buyer_setup','mark_buyer_setup_ready','save_actor_shipping',
    'read_bid_retry','reserve_entry','record_released_entry','write_verified_bid','read_exact_room_round','acquire_mapped_round','read_exact_claim','reserve_provider_lane',
    'bind_provider_intent','consume_verified_terminal','release_paid_room','read_winner_auth_claim','reserve_winner_auth'
   ) then execute format('grant execute on function %s to service_role',f.signature); end if;
 end loop;
end;
$access$;
