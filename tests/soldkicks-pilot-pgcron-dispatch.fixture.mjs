import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

test('pg_cron candidate is inert and only enqueues exact ready jobs over hardened pg_net',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema soldkicks_auction_direct; create schema vault; create schema net;
    create table net.http_request_queue(id bigint generated always as identity primary key,
      url text, params jsonb, headers jsonb, timeout_ms int);
    create function net.http_get(url text,params jsonb,headers jsonb,timeout_milliseconds int)
      returns bigint language sql as $$insert into net.http_request_queue(url,params,headers,timeout_ms)
      values ($1,$2,$3,$4) returning id$$;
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
  await db.exec(sql);
  const run=async()=>(await db.query('select soldkicks_auction_direct.dispatch_due_pilot_from_cron() outcome')).rows[0].outcome;
  const count=async()=>(await db.query('select count(*)::int n from net.http_request_queue')).rows[0].n;
  const fakeSecret='SyntheticFixtureBearerNeverUsable1234567890';
  const seed='insert into vault.decrypted_secrets values ($1,$2)';
  const secretName='soldkicks_direct_auction_scheduler_bearer';
  assert.equal(await run(),'idle');
  assert.equal(await count(),0);
  await db.exec('update public.sched_stub_ready set ready=true');
  assert.equal(await run(),'credential_unavailable');
  await db.query(seed,[secretName,fakeSecret]);
  await db.exec('grant select(headers) on net.http_request_queue to anon');
  assert.equal(await run(),'queue_acl_blocked');
  await db.exec('revoke select(headers) on net.http_request_queue from anon; grant update(url) on net.http_request_queue to authenticated');
  assert.equal(await run(),'queue_acl_blocked');
  await db.exec('revoke update(url) on net.http_request_queue from authenticated; grant truncate on net.http_request_queue to public');
  assert.equal(await run(),'queue_acl_blocked');
  await db.exec('revoke truncate on net.http_request_queue from public; grant usage on schema soldkicks_auction_direct to authenticated');
  await db.exec('set role authenticated');
  await assert.rejects(run(),/permission denied/);
  await db.exec('reset role');
  assert.equal(await count(),0);
  assert.equal(await run(),'enqueued');
  assert.deepEqual((await db.query('select url,params,headers,timeout_ms from net.http_request_queue')).rows,[{
    url:'https://soldkicks.com/api/internal/auction-worker',params:{},
    headers:{Authorization:'Bearer '+fakeSecret,'Cache-Control':'no-store'},timeout_ms:55000,
  }]);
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
  assert.equal(await run(),'enqueued');
  await db.query("insert into soldkicks_auction_direct.entry_evidence values ($1,$2,'pi_SyntheticHold')",[round,buyer]);
  assert.equal(await run(),'idle');
  assert.equal(await count(),2);
});
