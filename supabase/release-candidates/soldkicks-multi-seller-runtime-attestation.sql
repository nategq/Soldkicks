-- Install last after the reviewed private live ledger and scheduler migrations.
-- Installation does not open intake or authorize a provider operation.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
do $install$
begin
 if current_setting('soldkicks.multi_seller_runtime_install_scope',true)
       is distinct from 'aloahvgxogdhyflipppr:multi-seller-attestation-v1'
   or to_regnamespace('soldkicks_auction_multi_test') is not null
   or to_regclass('soldkicks_auction_direct.multi_live_disposition') is null
   or to_regclass('soldkicks_auction_direct.multi_live_winner_auth_leases') is null
   or to_regprocedure('soldkicks_auction_direct.dispatch_due_multi_seller_from_cron()') is null
   or to_regprocedure('soldkicks_auction_direct.multi_live_entry_hold_cleanup_due()') is null
   or to_regprocedure('public.soldkicks_auction_multi_live_release_unpaid_stock(uuid,uuid)') is null
   or to_regprocedure('public.soldkicks_auction_multi_live_browser_actor(uuid,uuid)') is null
   or to_regprocedure('public.soldkicks_auction_read_multi_seller_order_evidence(uuid,uuid)') is null
   or not exists(select 1 from soldkicks_auction_direct.multi_live_writer_control where singleton and not intake_open)
   or not exists(select 1 from soldkicks_auction_direct.multi_seller_mode where singleton and not onboarding_open and not round_mapping_open)
   or not exists(select 1 from soldkicks_auction_direct.multi_seller_admission_control_v1 where singleton and not preparation_open)
   then raise exception 'Run only on the closed SoldKicks live multi-seller schema';
 end if;
end
$install$;

-- No browser/API role, including service_role, can record a rollout check.
-- Store evidence only after observing the actual verified production deployment.
create table soldkicks_auction_direct.multi_live_runtime_evidence(
 singleton boolean primary key check(singleton),
 deployment_sha text check(deployment_sha ~ '^[a-f0-9]{40}$'),
 settlement_verified_at timestamptz,
 scheduler_credentials_checked_at timestamptz,
 scheduler_verified_at timestamptz,
 browser_verified_at timestamptz,
 check(deployment_sha is not null or num_nonnulls(settlement_verified_at,scheduler_credentials_checked_at,
    scheduler_verified_at,browser_verified_at)=0),
 check(scheduler_verified_at is null or (scheduler_credentials_checked_at is not null
    and scheduler_verified_at>=scheduler_credentials_checked_at)),
 check(browser_verified_at is null or (settlement_verified_at is not null and scheduler_verified_at is not null
    and browser_verified_at>=greatest(settlement_verified_at,scheduler_verified_at)))
);
insert into soldkicks_auction_direct.multi_live_runtime_evidence(singleton) values(true);
alter table soldkicks_auction_direct.multi_live_runtime_evidence enable row level security;
revoke all on soldkicks_auction_direct.multi_live_runtime_evidence from public,anon,authenticated,service_role;

create or replace function public.soldkicks_auction_multi_live_assert_scope(p_platform text,p_purpose text)
returns jsonb language sql stable security definer set search_path='' as $attest$
 select jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose',p_purpose) ||
  case when p_purpose in ('worker','browser') then jsonb_build_object('deploymentSha',e.deployment_sha) else '{}'::jsonb end
 from soldkicks_auction_direct.multi_live_runtime_evidence e
 where e.singleton and e.deployment_sha is not null
  and p_platform='acct_1UhWcfL3kS8Xmdg8' and to_regnamespace('soldkicks_auction_multi_test') is null
  and case p_purpose
    when 'settlement' then e.settlement_verified_at<=statement_timestamp()
    when 'scheduler' then e.scheduler_credentials_checked_at<=statement_timestamp()
    when 'worker' then greatest(e.settlement_verified_at,e.scheduler_verified_at)<=statement_timestamp()
        and e.settlement_verified_at is not null and e.scheduler_verified_at is not null
    when 'winner_auth' then e.browser_verified_at<=statement_timestamp()
    when 'browser' then e.browser_verified_at<=statement_timestamp()
    else false end
  and not exists(select 1 from (values
    ('public.sneaker_listings'::regclass,'multi_live_stock_listing','soldkicks_auction_direct.multi_live_block_stock_write()'::regprocedure),
    ('public.live_streams'::regclass,'multi_live_stock_pin','soldkicks_auction_direct.multi_live_block_stock_write()'::regprocedure),
    ('public.orders'::regclass,'multi_live_stock_order','soldkicks_auction_direct.multi_live_block_stock_write()'::regprocedure),
    ('public.bids'::regclass,'multi_live_stock_bid','soldkicks_auction_direct.multi_live_block_stock_write()'::regprocedure),
    ('public.live_bid_holds'::regclass,'multi_live_stock_hold','soldkicks_auction_direct.multi_live_block_stock_write()'::regprocedure),
    ('public.orders'::regclass,'multi_live_order_integrity','soldkicks_auction_direct.multi_live_order_integrity()'::regprocedure)
  ) a(relation,trigger_name,fn) where not exists(select 1 from pg_trigger t where t.tgrelid=a.relation
    and t.tgname=a.trigger_name and t.tgfoid=a.fn and t.tgenabled in ('O','A')))
  and not exists(select 1 from (values
    ('public.soldkicks_auction_multi_live_consume_verified_terminal(uuid,uuid,text,text,text)'::regprocedure),
    ('public.soldkicks_auction_multi_live_write_bid(uuid,uuid,uuid,integer)'::regprocedure),
    ('public.soldkicks_auction_multi_live_reserve_provider_lane(uuid,uuid,text,text,text)'::regprocedure),
    ('public.soldkicks_auction_multi_live_acquire_mapped_round(uuid,uuid)'::regprocedure),
    ('public.soldkicks_auction_multi_live_reserve_winner_auth(uuid,uuid,uuid,uuid,text,text)'::regprocedure),
    ('public.soldkicks_auction_multi_live_bind_entry_hold(uuid,uuid,uuid,text)'::regprocedure),
    ('public.soldkicks_auction_multi_live_finish_entry_hold_cleanup(uuid,text)'::regprocedure),
    ('public.soldkicks_auction_multi_live_release_unpaid_stock(uuid,uuid)'::regprocedure),
    ('public.soldkicks_auction_read_multi_seller_order_evidence(uuid,uuid)'::regprocedure)
   ) p(fn) where has_function_privilege('anon',p.fn,'EXECUTE')
    or has_function_privilege('authenticated',p.fn,'EXECUTE') or not has_function_privilege('service_role',p.fn,'EXECUTE'))
$attest$;
revoke all on function public.soldkicks_auction_multi_live_assert_scope(text,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_live_assert_scope(text,text) to service_role;
commit;
