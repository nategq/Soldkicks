-- Inert candidate: installs no job, Vault secret, extension, or payment flag.
-- Requires the separately reviewed multi-seller writer and its explicit DB
-- attestation, plus the already-private managed HTTP extension.
begin;
create function soldkicks_auction_direct.request_multi_seller_scheduler(p_probe boolean)
returns text language plpgsql security invoker set search_path='' as $dispatch$
declare k text; n int; ts text; sig text; status_code int; response_state text; attestation jsonb;
begin
  if p_probe is null or to_regprocedure('public.soldkicks_auction_multi_live_assert_scope(text,text)') is null
    or to_regprocedure('public.soldkicks_auction_multi_live_list_due_rounds(integer)') is null
    or to_regprocedure('soldkicks_auction_direct.multi_live_entry_hold_cleanup_due()') is null
    or to_regprocedure('soldkicks_auction_direct.multi_live_unpaid_stock_release_due()') is null
    or to_regprocedure('public.soldkicks_auction_multi_live_list_unpaid_stock_releases(integer)') is null
    or to_regprocedure('public.soldkicks_auction_multi_live_release_unpaid_stock(uuid,uuid)') is null
    or to_regprocedure('soldkicks_auction_http.http(soldkicks_auction_http.http_request)') is null
    or to_regprocedure('extensions.hmac(bytea,bytea,text)') is null
    or to_regclass('vault.decrypted_secrets') is null then return 'unavailable'; end if;
  if exists(select 1 from unnest(array['anon','authenticated','service_role']::text[]) r(role_name)
    where has_schema_privilege(r.role_name,'soldkicks_auction_http','USAGE')) then return 'unavailable'; end if;
  if not pg_try_advisory_xact_lock(204670932,82644928) then return 'busy'; end if;
  attestation:=public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','scheduler');
  if attestation->>'state' is distinct from 'multi_seller_runtime_verified'
    or attestation->>'databaseRef' is distinct from 'aloahvgxogdhyflipppr'
    or attestation->>'purpose' is distinct from 'scheduler' then return 'unavailable'; end if;
  if not p_probe and not exists(select 1 from public.soldkicks_auction_multi_live_list_due_rounds(1)) then
    -- Do not depend on auction status or new bid intake: an interrupted
    -- verification can otherwise strand a tentative card authorization.
    if soldkicks_auction_direct.multi_live_entry_hold_cleanup_due() is distinct from true
      and soldkicks_auction_direct.multi_live_unpaid_stock_release_due() is distinct from true
      then return 'idle'; end if;
  end if;
  select count(*)::int,max(decrypted_secret) into n,k from vault.decrypted_secrets
    where name='soldkicks_multi_seller_auction_scheduler';
  if n<>1 or k is null or k!~'^[A-Za-z0-9_-]{32,160}$' then return 'credential_unavailable'; end if;
  ts:=floor(extract(epoch from clock_timestamp()))::bigint::text;
  sig:=encode(extensions.hmac(convert_to(
    (case when p_probe then 'soldkicks-auction-multi-seller-probe-v1' else 'soldkicks-auction-multi-seller-v1' end)||
    ':HEAD:/api/internal/auction-multi-seller-scheduler:'||ts,'UTF8'),
    convert_to(k,'UTF8'),'sha256'),'hex');
  select response.status,(select h.value from unnest(response.headers) h
      where lower(h.field)='x-soldkicks-auction-state' limit 1)
    into status_code,response_state
    from soldkicks_auction_http.http((
      'HEAD','https://soldkicks.com/api/internal/auction-multi-seller-scheduler',
      array[soldkicks_auction_http.http_header('x-soldkicks-auction-time',ts),
        soldkicks_auction_http.http_header('x-soldkicks-auction-signature',sig)] ||
        case when p_probe then array[soldkicks_auction_http.http_header('x-soldkicks-auction-purpose','probe')]
             else array[]::soldkicks_auction_http.http_header[] end,
      null,null)::soldkicks_auction_http.http_request) response;
  if p_probe and status_code=200 and response_state='verified_read_only' then return response_state; end if;
  if not p_probe and status_code=202 and response_state='accepted' then return response_state; end if;
  return 'review';
exception when others then
  return 'review';
end;
$dispatch$;
create function soldkicks_auction_direct.dispatch_due_multi_seller_from_cron()
returns text language sql security invoker set search_path='' as $f$
 select soldkicks_auction_direct.request_multi_seller_scheduler(false)
$f$;

-- An acceptance probe exercises Vault, HMAC, the exact deployed HTTPS route
-- and scheduler attestation, but may never claim a round or contact Stripe.
create function soldkicks_auction_direct.probe_multi_seller_scheduler()
returns text language sql security invoker set search_path='' as $f$
 select soldkicks_auction_direct.request_multi_seller_scheduler(true)
$f$;

-- Explicit owner-run registration; applying this migration does not schedule
-- work, enable bidding, or provision any secret. No browser/API-role grants.
create function soldkicks_auction_direct.register_multi_seller_scheduler_job()
returns text language plpgsql security invoker set search_path='' as $register$
declare
  job_name constant text := 'soldkicks-multi-seller-auction-settlement';
  schedule_text constant text := '* * * * *';
  command_text constant text := 'select soldkicks_auction_direct.dispatch_due_multi_seller_from_cron();';
  existing_count bigint;
begin
  if current_user <> 'postgres' or to_regprocedure('cron.schedule(text,text,text)') is null
     or to_regclass('cron.job') is null then return 'unavailable'; end if;
  if not pg_try_advisory_xact_lock(204670932,82644929) then return 'busy'; end if;
  select count(*) into existing_count from cron.job where jobname=job_name;
  if existing_count>0 and (existing_count<>1 or not exists (
    select 1 from cron.job where jobname=job_name and username=current_user
      and database=current_database() and schedule=schedule_text and command=command_text and active
  )) then return 'job_conflict'; end if;
  if soldkicks_auction_direct.probe_multi_seller_scheduler() <> 'verified_read_only' then return 'probe_unverified'; end if;
  if existing_count=1 then return 'already_registered'; end if;
  perform cron.schedule(job_name,schedule_text,command_text);
  return 'registered';
exception when others then
  return 'review';
end
$register$;
revoke all on function soldkicks_auction_direct.request_multi_seller_scheduler(boolean),
  soldkicks_auction_direct.dispatch_due_multi_seller_from_cron(),
  soldkicks_auction_direct.probe_multi_seller_scheduler(),
  soldkicks_auction_direct.register_multi_seller_scheduler_job()
  from public,anon,authenticated,service_role;
commit;
