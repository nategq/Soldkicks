-- Inert candidate: installs no job, Vault secret, extension, or payment flag.
-- Requires the separately reviewed multi-seller writer and its explicit DB
-- attestation, plus the already-private managed HTTP extension.
begin;
create function soldkicks_auction_direct.dispatch_due_multi_seller_from_cron()
returns text language plpgsql security invoker set search_path='' as $dispatch$
declare k text; n int; ts text; sig text; status_code int; response_state text; attestation jsonb;
begin
  if to_regprocedure('public.soldkicks_auction_multi_live_assert_scope(text,text)') is null
    or to_regprocedure('public.soldkicks_auction_multi_live_list_due_rounds(integer)') is null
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
  if not exists(select 1 from public.soldkicks_auction_multi_live_list_due_rounds(1)) then return 'idle'; end if;
  select count(*)::int,max(decrypted_secret) into n,k from vault.decrypted_secrets
    where name='soldkicks_multi_seller_auction_scheduler';
  if n<>1 or k is null or k!~'^[A-Za-z0-9_-]{32,160}$' then return 'credential_unavailable'; end if;
  ts:=floor(extract(epoch from clock_timestamp()))::bigint::text;
  sig:=encode(extensions.hmac(convert_to(
    'soldkicks-auction-multi-seller-v1:HEAD:/api/internal/auction-multi-seller-scheduler:'||ts,'UTF8'),
    convert_to(k,'UTF8'),'sha256'),'hex');
  select response.status,(select h.value from unnest(response.headers) h
      where lower(h.field)='x-soldkicks-auction-state' limit 1)
    into status_code,response_state
    from soldkicks_auction_http.http((
      'HEAD','https://soldkicks.com/api/internal/auction-multi-seller-scheduler',
      array[soldkicks_auction_http.http_header('x-soldkicks-auction-time',ts),
        soldkicks_auction_http.http_header('x-soldkicks-auction-signature',sig)],
      null,null)::soldkicks_auction_http.http_request) response;
  if status_code=202 and response_state='accepted' then return response_state; end if;
  return 'review';
exception when others then
  return 'review';
end;
$dispatch$;
revoke all on function soldkicks_auction_direct.dispatch_due_multi_seller_from_cron()
  from public,anon,authenticated,service_role;
commit;
