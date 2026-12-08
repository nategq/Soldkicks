import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {schedulerHeaders} from './soldkicks-auction-production-config.fixture.mjs';

test('pg_cron candidate signs a direct HTTPS request only for exact ready work',async t=>{
  const db=new PGlite({extensions:{pgcrypto}});t.after(()=>db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema soldkicks_auction_direct; create schema vault; create schema net; create schema extensions;
    create extension pgcrypto with schema extensions;
    create table net.http_request_queue(headers jsonb);
    grant all on net.http_request_queue to public;
    create table vault.decrypted_secrets(name text,decrypted_secret text);
    create table soldkicks_auction_direct.due_rounds(round_id uuid,seller_id uuid,seller_account text);
    create table soldkicks_auction_direct.entry_attempts(
      round_id uuid,buyer_id uuid,seller_account text,hold_intent_id text,hold_bound_at timestamptz,
      cleanup_completed_at timestamptz,cleanup_next_attempt_at timestamptz);
    create table soldkicks_auction_direct.entry_evidence(round_id uuid,buyer_id uuid,intent_id text);
    create table public.sched_stub_ready(ready boolean);
    insert into public.sched_stub_ready values(false);
    create function public.soldkicks_auction_list_due_mapped_pilot_rounds(uuid,text,integer)
      returns table ("roomId" uuid,"roundId" uuid) language sql as $$
        select gen_random_uuid(),gen_random_uuid() from public.sched_stub_ready
        where ready and $1='9ed2292f-23c8-45e7-befd-1af15b9d43f6' and $2='acct_1Uk6uMQ6vSdwFPCm' and $3=1$$;
  `);
  const sql=await readFile(new URL('../supabase/release-candidates/soldkicks-live-direct-auction-pgcron-dispatch.sql',import.meta.url),'utf8');
  await db.exec(sql.replace('create extension http with schema soldkicks_auction_http;',()=>`
    create type soldkicks_auction_http.http_header as (field text,value text);
    create type soldkicks_auction_http.http_request as (
      method text,uri text,headers soldkicks_auction_http.http_header[],content_type text,content text);
    create table public.scheduler_test_calls(request soldkicks_auction_http.http_request);
    create table public.scheduler_test_result(status integer,content text);
    insert into public.scheduler_test_result values (200,'verified_read_only');
    create function soldkicks_auction_http.http_header(text,text) returns soldkicks_auction_http.http_header
      language sql as $$select ($1,$2)::soldkicks_auction_http.http_header$$;
    create function soldkicks_auction_http.http(soldkicks_auction_http.http_request)
      returns table(status integer,headers soldkicks_auction_http.http_header[]) language plpgsql as $$
      begin
        insert into public.scheduler_test_calls values ($1);
        return query select r.status,array[soldkicks_auction_http.http_header('X-SoldKicks-Auction-State',r.content)]
          from public.scheduler_test_result r;
      end $$;
  `));
  const run=async()=>(await db.query('select soldkicks_auction_direct.dispatch_due_pilot_from_cron() outcome')).rows[0].outcome;
  const count=async()=>(await db.query('select count(*)::int n from public.scheduler_test_calls')).rows[0].n;
  const fakeSecret='SyntheticFixtureSecretNeverUsable1234567890';
  const seed='insert into vault.decrypted_secrets values ($1,$2)';
  const secretName='soldkicks_direct_auction_scheduler';
  assert.equal(await run(),'idle');
  assert.equal(await count(),0);
  await db.exec('update public.sched_stub_ready set ready=true');
  assert.equal(await run(),'credential_unavailable');
  await db.query(seed,[secretName,fakeSecret]);
  await db.exec('grant usage on schema soldkicks_auction_http to authenticated');
  assert.equal(await run(),'http_schema_acl_blocked');
  await db.exec('revoke usage on schema soldkicks_auction_http from authenticated; grant usage on schema soldkicks_auction_direct to authenticated');
  await db.exec('set role authenticated');
  await assert.rejects(run(),/permission denied/);
  await db.exec('reset role');
  assert.equal(await count(),0);
  assert.equal(await run(),'verified_read_only');
  assert.deepEqual((await db.query('select (request).method,(request).uri,(request).content from public.scheduler_test_calls')).rows,[{
    method:'HEAD',uri:'https://soldkicks.com/api/internal/auction-worker',content:null,
  }]);
  const headers=(await db.query('select h.field,h.value from public.scheduler_test_calls cross join lateral unnest((request).headers) h')).rows;
  const requestHeaders=Object.fromEntries(headers.map(({field,value})=>[field,value]));
  assert.deepEqual(requestHeaders,schedulerHeaders(fakeSecret,requestHeaders['x-soldkicks-auction-time']));
  assert.ok(Math.abs(Math.floor(Date.now()/1000)-Number(requestHeaders['x-soldkicks-auction-time']))<=30);
  assert.equal((await db.query('select count(*)::int n from net.http_request_queue')).rows[0].n,0);
  await db.query(seed,[secretName,fakeSecret]);
  assert.equal(await run(),'credential_unavailable');
  await db.exec('delete from vault.decrypted_secrets; update public.sched_stub_ready set ready=false');
  await db.query(seed,[secretName,fakeSecret]);
  const round='00000000-0000-4000-8000-000000000001',buyer='00000000-0000-4000-8000-000000000002';
  await db.query('insert into soldkicks_auction_direct.due_rounds values($1,$2,$3)',[
    round,'9ed2292f-23c8-45e7-befd-1af15b9d43f6','acct_1Uk6uMQ6vSdwFPCm']);
  await db.query(`insert into soldkicks_auction_direct.entry_attempts
    values($1,$2,'acct_1Uk6uMQ6vSdwFPCm','pi_SyntheticHold',now()-interval '1 minute',null,null)`,[round,buyer]);
  assert.equal(await run(),'idle');
  await db.exec("update soldkicks_auction_direct.entry_attempts set hold_bound_at=now()-interval '3 minutes'");
  await db.exec("update public.scheduler_test_result set status=202,content='accepted'");
  assert.equal(await run(),'accepted');
  await db.query("insert into soldkicks_auction_direct.entry_evidence values ($1,$2,'pi_SyntheticHold')",[round,buyer]);
  assert.equal(await run(),'idle');
  assert.equal(await count(),2);
  await db.exec("update public.sched_stub_ready set ready=true; update public.scheduler_test_result set status=503,content='redacted'");
  assert.equal(await run(),'review');
});
