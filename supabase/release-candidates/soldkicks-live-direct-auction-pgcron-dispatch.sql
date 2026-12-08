-- Optional private production scheduler, installed inert. Requires the audited
-- canonical scheduler + entry hold recovery and prior pg_net queue isolation.
-- It never enrolls a cron job, writes Vault or dispatches on migration.
begin;
create function soldkicks_auction_direct.dispatch_due_pilot_from_cron()
returns text language plpgsql security invoker set search_path='' as $dispatch$
declare bearer text; n int;
begin
  -- pg_net temporarily stores raw Authorization headers in its request queue.
  -- Do not decrypt the bearer or schedule any network request while a low-
  -- privilege role could read, insert, modify, truncate or delete that queue.
  if to_regclass('net.http_request_queue') is null
     or to_regprocedure('net.http_get(text,jsonb,jsonb,integer)') is null
     or to_regclass('vault.decrypted_secrets') is null then
    return 'extensions_unavailable';
  end if;
  if exists (
    select 1 from unnest(array['anon','authenticated']::text[]) as r(role_name)
    where has_any_column_privilege(r.role_name,'net.http_request_queue','SELECT,INSERT,UPDATE')
       or has_table_privilege(r.role_name,'net.http_request_queue','DELETE,TRUNCATE')
  ) then
    return 'queue_acl_blocked';
  end if;
  -- Prevent double enqueue between a manual probe and a scheduled tick.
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
  select count(*)::int,max(decrypted_secret) into n,bearer
    from vault.decrypted_secrets where name='soldkicks_direct_auction_scheduler_bearer';
  if n<>1 or bearer is null or bearer!~'^[A-Za-z0-9_-]{32,160}$' then return 'credential_unavailable'; end if;
  perform net.http_get(url:='https://soldkicks.com/api/internal/auction-worker',
    params:='{}'::jsonb,
    headers:=jsonb_build_object('Authorization','Bearer '||bearer,'Cache-Control','no-store'),
    timeout_milliseconds:=55000);
  return 'enqueued';
exception when others then
  -- Avoid including query args, Vault values or network detail in cron logs.
  return 'review';
end;
$dispatch$;
revoke all on function soldkicks_auction_direct.dispatch_due_pilot_from_cron()
  from public,anon,authenticated,service_role;
commit;
