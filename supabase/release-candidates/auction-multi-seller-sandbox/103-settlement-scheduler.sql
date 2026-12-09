-- Optional unattended Sandbox dispatch. Install as the Sandbox database owner
-- after supplying the dedicated worker bearer and Preview bypass in Vault.
begin;
do $guard$
begin
 if current_user<>'postgres' or current_setting('soldkicks.multi_seller_sandbox_install_scope',true)
      is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:multi-seller-scheduler-v1'
   or to_regnamespace('soldkicks_auction_direct') is not null
   or to_regclass('vault.decrypted_secrets') is null
   or to_regprocedure('cron.schedule(text,text,text)') is null
   or to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
   or not exists(select 1 from soldkicks_auction_multi_test.scope
       where singleton and database_ref='uorfkmptxsgwdkezacyc' and not livemode)
 then raise exception 'Not an approved Sandbox settlement scheduler install'; end if;
end;
$guard$;

create or replace function soldkicks_auction_multi_test.dispatch_due_rounds()
returns integer language plpgsql security definer set search_path='' as $dispatch$
declare scope_row soldkicks_auction_multi_test.scope%rowtype;
 worker_bearer text; preview_bypass text; counts integer; queued integer:=0;
 due record;
begin
 select * into strict scope_row from soldkicks_auction_multi_test.scope where singleton;
 if scope_row.database_ref<>'uorfkmptxsgwdkezacyc' or scope_row.livemode
   or scope_row.origin !~ '^https://soldkicks-[a-z0-9]{8,12}-extra-a4a9[.]vercel[.]app$'
 then raise exception 'Sandbox settlement scope unavailable'; end if;
 select count(*),max(decrypted_secret) into counts,worker_bearer from vault.decrypted_secrets
   where name='soldkicks_multi_seller_sandbox_worker';
 if counts<>1 or length(coalesce(worker_bearer,''))<32 then raise exception 'Sandbox worker binding unavailable'; end if;
 select count(*),max(decrypted_secret) into counts,preview_bypass from vault.decrypted_secrets
   where name='soldkicks_multi_seller_sandbox_preview_bypass';
 if counts<>1 or coalesce(preview_bypass,'') !~ '^[A-Za-z0-9_-]{12,180}$'
 then raise exception 'Sandbox Preview protection binding unavailable'; end if;
 for due in select room_id,round_id from soldkicks_auction_multi_test.due_rounds
   where state in ('open','claimed') and closes_at<=statement_timestamp()
   order by (state='open') desc,closes_at,round_id limit 20
 loop
   perform net.http_post(
     url:=scope_row.origin||'/api/internal/auction-multi-seller-sandbox-worker',
     body:=jsonb_build_object('roomId',due.room_id,'roundId',due.round_id),
     headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||worker_bearer,
       'x-vercel-protection-bypass',preview_bypass),timeout_milliseconds:=25000
   );
   queued:=queued+1;
 end loop;
 return queued;
end;
$dispatch$;

revoke all on function soldkicks_auction_multi_test.dispatch_due_rounds()
 from public,anon,authenticated,service_role;
select cron.schedule('soldkicks-multi-seller-sandbox-settlement','* * * * *',
 'select soldkicks_auction_multi_test.dispatch_due_rounds();');
commit;
