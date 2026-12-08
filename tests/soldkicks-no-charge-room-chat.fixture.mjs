import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const host='a0000000-0000-4000-8000-000000000001';
const buyerA='a0000000-0000-4000-8000-000000000002';
const buyerB='a0000000-0000-4000-8000-000000000003';
const room='b0000000-0000-4000-8000-000000000001';
const preparing='b0000000-0000-4000-8000-000000000002';

test('disposable room chat uses separate buyer sessions, verified actor policy, and zero commerce rows',async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(source('tests/postgres-supabase-fixture.sql'));
  await db.exec(source('supabase/schema.sql'));
  for(const id of [host,buyerA,buyerB])await db.query('insert into auth.users(id) values ($1)',[id]);
  await db.query('insert into public.live_streams(id,seller_id,title,status) values ($1,$2,$3,$4),($5,$6,$7,$8)',
    [room,host,'Practice only','live',preparing,buyerA,'Not public','preparing']);

  const login=async(id,role='authenticated')=>{
    await db.exec('reset role; set role '+role);
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id??'']);
  };
  const send=(roomId,author,text)=>db.query('insert into public.live_chat(stream_id,author_id,body) values ($1,$2,$3)',[roomId,author,text]);
  await login(null,'anon');
  assert.equal((await db.query('select count(*)::int as n from public.live_streams')).rows[0].n,1);
  await assert.rejects(send(room,buyerA,'guest must not speak'),/permission denied/);

  await login(buyerA);
  await assert.rejects(send(room,buyerB,'impersonated message'),/policy/);
  await assert.rejects(send(preparing,buyerA,'not live'),/policy/);
  await send(room,buyerA,'QA buyer A message');

  await login(buyerB);
  assert.equal((await db.query('select body from public.live_chat where stream_id=$1',[room])).rows[0].body,'QA buyer A message');
  await send(room,buyerB,'QA buyer B message');

  await login(host);
  assert.deepEqual((await db.query('select author_id from public.live_chat where stream_id=$1 order by id',[room])).rows,
    [{author_id:buyerA},{author_id:buyerB}]);
  await db.exec('reset role');
  await db.query("update public.live_streams set status='ended' where id=$1",[room]);
  await db.query('update public.live_chat set created_at=now()-interval \'10 seconds\' where stream_id=$1',[room]);
  await login(buyerB);
  await assert.rejects(send(room,buyerB,'chat closed'),/policy/);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select (select count(*)::int from public.bids) as bids,(select count(*)::int from public.orders) as orders')).rows,
    [{bids:0,orders:0}]);
});
