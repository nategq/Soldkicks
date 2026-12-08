-- Optional private production scheduler, installed inert. It never enrolls
-- a cron job, writes Vault, or dispatches on migration.
begin;
create schema soldkicks_auction_http;
revoke all on schema soldkicks_auction_http from public,anon,authenticated,service_role;
create extension http with schema soldkicks_auction_http;

create function soldkicks_auction_direct.dispatch_due_pilot_from_cron()
returns text language plpgsql security invoker
set search_path=''
-- Keep managed libcurl TLS and timeout defaults. HEAD does not follow redirects.
as $dispatch$
declare scheduler_secret text; n int; signed_at text; signature text; response_status int; response_state text;
begin
  -- This call goes directly over HTTPS, without using the shared pg_net queue.
  if to_regprocedure('soldkicks_auction_http.http(soldkicks_auction_http.http_request)') is null
     or to_regclass('vault.decrypted_secrets') is null
     or to_regprocedure('extensions.hmac(bytea,bytea,text)') is null then
    return 'extensions_unavailable';
  end if;
  if exists (
    select 1 from unnest(array['anon','authenticated','service_role']::text[]) as r(role_name)
    where has_schema_privilege(r.role_name,'soldkicks_auction_http','USAGE')
  ) then
    return 'http_schema_acl_blocked';
  end if;
  -- Prevent a manual call from overlapping the scheduled tick.
  if not pg_try_advisory_xact_lock(204670932,82644927) then return 'busy'; end if;
  if not exists (
    select 1 from public.soldkicks_auction_list_due_mapped_pilot_rounds(
      '9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid,'acct_1Uk6uMQ6vSdwFPCm',1)
  ) and not exists (
    select 1 from soldkicks_auction_direct.entry_attempts a
    join soldkicks_auction_direct.due_rounds r on r.round_id=a.round_id
    where a.seller_account='acct_1Uk6uMQ6vSdwFPCm'
      and r.seller_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid
      and r.seller_account=a.seller_account and a.hold_intent_id is not null
      and a.hold_bound_at<=clock_timestamp()-interval '2 minutes'
      and a.cleanup_completed_at is null
      and coalesce(a.cleanup_next_attempt_at,a.hold_bound_at)<=clock_timestamp()
      and not exists (select 1 from soldkicks_auction_direct.entry_evidence e
        where e.round_id=a.round_id and e.buyer_id=a.buyer_id and e.intent_id=a.hold_intent_id)
  ) then return 'idle'; end if;
  select count(*)::int,max(decrypted_secret) into n,scheduler_secret
    from vault.decrypted_secrets where name='soldkicks_direct_auction_scheduler';
  if n<>1 or scheduler_secret is null or scheduler_secret!~'^[A-Za-z0-9_-]{32,160}$' then
    return 'credential_unavailable';
  end if;
  signed_at:=floor(extract(epoch from clock_timestamp()))::bigint::text;
  signature:=encode(extensions.hmac(convert_to('soldkicks-auction-dispatch-v2:HEAD:/api/internal/auction-worker:'||signed_at,'UTF8'),
    convert_to(scheduler_secret,'UTF8'),'sha256'),'hex');
  select response.status, (select h.value from unnest(response.headers) h
    where lower(h.field)='x-soldkicks-auction-state' limit 1)
    into response_status,response_state
    from soldkicks_auction_http.http((
      'HEAD','https://soldkicks.com/api/internal/auction-worker',
      array[soldkicks_auction_http.http_header('x-soldkicks-auction-time',signed_at),
        soldkicks_auction_http.http_header('x-soldkicks-auction-signature',signature)],
      null,null
    )::soldkicks_auction_http.http_request) as response;
  if response_status=200 and response_state='verified_read_only' then return response_state; end if;
  if response_status=202 and response_state='accepted' then return response_state; end if;
  return 'review';
exception when others then
  -- Keep Vault values, signatures and response details out of cron logs.
  return 'review';
end;
$dispatch$;
revoke all on function soldkicks_auction_direct.dispatch_due_pilot_from_cron()
  from public,anon,authenticated,service_role;
commit;
