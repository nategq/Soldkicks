-- Install after the production multi-seller runtime attestation. This RPC
-- reads the launch controls without opening admission or changing evidence.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '12s';

create function public.soldkicks_auction_read_multi_seller_launch_status(p_deployment_sha text)
returns jsonb language sql stable security definer set search_path = '' as $status$
  select jsonb_build_object(
    'sellerOnboarding', exists (
      select 1 from soldkicks_auction_direct.multi_seller_mode where singleton and onboarding_open
    ),
    'liveAuctions', exists (
      select 1 from soldkicks_auction_direct.multi_seller_mode m
      cross join soldkicks_auction_direct.multi_seller_admission_control_v1 a
      where m.singleton and m.round_mapping_open and a.singleton and a.preparation_open
        and soldkicks_auction_direct.multi_live_enabled()
        and p_deployment_sha ~ '^[a-f0-9]{40}$'
        and public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8', 'browser')->>'deploymentSha' = p_deployment_sha
    )
  )
$status$;

revoke all on function public.soldkicks_auction_read_multi_seller_launch_status(text) from public, anon, authenticated, service_role;
grant execute on function public.soldkicks_auction_read_multi_seller_launch_status(text) to service_role;
notify pgrst, 'reload schema';
commit;
