import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHmac} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';

test('cron candidate waits for an attested due round and signs only its exact canonical HEAD route',async t=>{
 const db=new PGlite({extensions:{pgcrypto}});t.after(()=>db.close());
 await db.exec(`create role anon; create role authenticated; create role service_role;
   create schema soldkicks_auction_direct; create schema soldkicks_auction_http;
   create schema cron; create table cron.job(jobid bigint generated always as identity,
     jobname text, username text,database text,schedule text,command text,active bool);
   create function cron.schedule(text,text,text) returns bigint language sql as $$
      insert into cron.job(jobname,username,database,schedule,command,active)
      values($1,current_user,current_database(),$2,$3,true) returning jobid$$;
   create schema vault; create schema extensions; create extension pgcrypto with schema extensions;
   create table vault.decrypted_secrets(name text,decrypted_secret text);
   create table public.scheduler_fixture_state(allowed bool,due bool,hold_due bool,stock_due bool);
   insert into public.scheduler_fixture_state values(false,false,false,false);
   create function soldkicks_auction_direct.multi_live_entry_hold_cleanup_due() returns bool language sql as $$
     select hold_due from public.scheduler_fixture_state$$;
   create function soldkicks_auction_direct.multi_live_unpaid_stock_release_due() returns bool language sql as $$
     select stock_due from public.scheduler_fixture_state$$;
   create function public.soldkicks_auction_multi_live_list_unpaid_stock_releases(integer) returns jsonb language sql as $$select '[]'::jsonb$$;
   create function public.soldkicks_auction_multi_live_release_unpaid_stock(uuid,uuid) returns text language sql as $$select 'review'::text$$;
   create function public.soldkicks_auction_multi_live_assert_scope(text,text) returns jsonb language sql as $$
     select case when allowed then jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose',$2) end
     from public.scheduler_fixture_state where $1='acct_1UhWcfL3kS8Xmdg8'$$;
   create function public.soldkicks_auction_multi_live_list_due_rounds(int)
     returns table("roomId" uuid,"roundId" uuid) language sql as $$
      select gen_random_uuid(),gen_random_uuid() from public.scheduler_fixture_state where due and $1=1$$;
   create type soldkicks_auction_http.http_header as (field text,value text);
   create type soldkicks_auction_http.http_request as (method text,url text,headers soldkicks_auction_http.http_header[],content_type text,content text);
   create function soldkicks_auction_http.http_header(text,text) returns soldkicks_auction_http.http_header language sql as $$select row($1,$2)::soldkicks_auction_http.http_header$$;
   create table public.fixture_calls(request soldkicks_auction_http.http_request);
   create function soldkicks_auction_http.http(soldkicks_auction_http.http_request)
     returns table(status int,headers soldkicks_auction_http.http_header[]) language plpgsql as $$
      begin insert into public.fixture_calls values($1);
        if exists(select 1 from unnest(($1).headers) h where lower(h.field)='x-soldkicks-auction-purpose' and h.value='probe')
        then return query select 200,array[soldkicks_auction_http.http_header('X-SoldKicks-Auction-State','verified_read_only')];
        else return query select 202,array[soldkicks_auction_http.http_header('X-SoldKicks-Auction-State','accepted')]; end if;
      end $$;`);
 const script=await readFile(new URL('../supabase/release-candidates/soldkicks-multi-seller-live-scheduler.sql',import.meta.url),'utf8');
 await db.exec(script);
 const run=async()=>(await db.query('select soldkicks_auction_direct.dispatch_due_multi_seller_from_cron() outcome')).rows[0].outcome;
 assert.equal(await run(),'unavailable');
 const probe=async()=>(await db.query('select soldkicks_auction_direct.probe_multi_seller_scheduler() outcome')).rows[0].outcome;
 const register=async()=>(await db.query('select soldkicks_auction_direct.register_multi_seller_scheduler_job() outcome')).rows[0].outcome;
 assert.equal(await probe(),'unavailable');
 assert.equal(await register(),'probe_unverified');
 assert.deepEqual((await db.query('select jobname from cron.job')).rows,[]);
 assert.equal((await db.query("select has_function_privilege('service_role','soldkicks_auction_direct.register_multi_seller_scheduler_job()','execute') allowed")).rows[0].allowed,false);

 await db.exec('update public.scheduler_fixture_state set allowed=true');
 assert.equal(await run(),'idle');
 await db.exec('update public.scheduler_fixture_state set due=true');
 assert.equal(await run(),'credential_unavailable');
 const key='FixtureSchedulerNeverUsableSome1234';
 await db.query('insert into vault.decrypted_secrets values ($1,$2)',['soldkicks_multi_seller_auction_scheduler',key]);
 await db.exec('grant usage on schema soldkicks_auction_http to authenticated');
 assert.equal(await run(),'unavailable');
 await db.exec('revoke usage on schema soldkicks_auction_http from authenticated');
 assert.equal(await run(),'accepted');
 const info=(await db.query('select (request).method,(request).url from public.fixture_calls')).rows;
 assert.deepEqual(info,[{method:'HEAD',url:'https://soldkicks.com/api/internal/auction-multi-seller-scheduler'}]);
 const h=Object.fromEntries((await db.query('select h.field,h.value from public.fixture_calls cross join lateral unnest((request).headers) h')).rows.map(row=>[row.field,row.value]));
 assert.equal(h['x-soldkicks-auction-signature'],createHmac('sha256',key).update(
  'soldkicks-auction-multi-seller-v1:HEAD:/api/internal/auction-multi-seller-scheduler:'+h['x-soldkicks-auction-time']).digest('hex'));
 await db.exec('update public.scheduler_fixture_state set due=false');
 assert.equal(await probe(),'verified_read_only'); // No synthetic due round needed for credential/endpoint proof.
 assert.equal(await run(),'idle');
 await db.exec('update public.scheduler_fixture_state set hold_due=true');
 assert.equal(await run(),'accepted'); // Bound hold recovery wakes scheduler with zero due auction rounds.
 await db.exec('update public.scheduler_fixture_state set hold_due=false,stock_due=true');
 assert.equal(await run(),'accepted'); // A terminal stock release also wakes an otherwise-idle tick.
 await db.exec('update public.scheduler_fixture_state set stock_due=false');
 assert.equal(await run(),'idle');
 assert.equal(await register(),'registered');
 assert.equal(await register(),'already_registered');
 assert.deepEqual((await db.query('select jobname,schedule,command,active from cron.job')).rows,[{
  jobname:'soldkicks-multi-seller-auction-settlement',schedule:'* * * * *',
  command:'select soldkicks_auction_direct.dispatch_due_multi_seller_from_cron();',active:true,
 }]);
 const probeRows=(await db.query(`select (request).headers from public.fixture_calls c where exists(
   select 1 from unnest((c.request).headers) h where lower(h.field)='x-soldkicks-auction-purpose'
 )`)).rows;
 assert.equal(probeRows.length,3);
 const secretProbe=(await db.query(`select h.field,h.value from public.fixture_calls c cross join lateral unnest((c.request).headers) h
  where exists(select 1 from unnest((c.request).headers) p where lower(p.field)='x-soldkicks-auction-purpose') limit 3`)).rows;
 const probeHeader=Object.fromEntries(secretProbe.map(row=>[row.field,row.value]));
 assert.equal(probeHeader['x-soldkicks-auction-purpose'],'probe');
 assert.equal(probeHeader['x-soldkicks-auction-signature'],createHmac('sha256',key).update(
  'soldkicks-auction-multi-seller-probe-v1:HEAD:/api/internal/auction-multi-seller-scheduler:'+probeHeader['x-soldkicks-auction-time']).digest('hex'));
 await db.exec(`update cron.job set command='select 2'`);
 assert.equal(await register(),'job_conflict');

});
