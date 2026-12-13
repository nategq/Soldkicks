// Explicit isolated runner, outside tests/*.test.mjs. Requires node-postgres
// and a fresh local throwaway PostgreSQL DB; never accepts a URL or remote host.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import {runOrdinaryStorefrontLedgerFixture} from './ordinary-storefront-ledger-fixture.mjs';

const database='soldkicks_storefront_race_fixture';
const local={
  host:'127.0.0.1',port:55432,database,user:'postgres',password:'',ssl:false,
  connectionTimeoutMillis:5000,application_name:'soldkicks-storefront-race-fixture',
  options:'-c statement_timeout=12000 -c idle_in_transaction_session_timeout=15000',
};

async function connect(){
  const connection=new pg.Client(local);
  await connection.connect();
  return connection;
}

async function waitForBlocker(observer,waiterPid,blockerPid,isFinished){
  const deadline=Date.now()+5000;
  do {
    if(isFinished()) assert.fail('Second statement completed without blocking');
    const {rows:[row]}=await observer.query('select $2::integer = any(pg_blocking_pids($1::integer)) as waiting',
      [waiterPid,blockerPid]);
    if(row.waiting) return;
    await delay(25);
  } while(Date.now()<deadline);
  assert.fail('Did not observe the canonical parent row blocking the other connection');
}

function tracked(promise){
  let done=false;
  const settled=promise.then(value=>({value}),error=>({error})).finally(()=>{done=true;});
  return {settled,isFinished:()=>done};
}

test('native PostgreSQL serializes ordinary storefront confirmation and relist in both orders',async()=>{
  assert.equal(process.env.SOLDKICKS_RUN_NATIVE_STOREFRONT_RACE,'isolated-loopback-fixture',
    'Explicit disposable-loopback opt-in required');
  const owner=await connect();
  const clients=[owner];
  try{
    const {rows:[identity]}=await owner.query(`select current_database() as database,current_user as username,
      current_setting('server_version_num')::integer as version,
      not exists (select 1 from information_schema.tables where table_schema='public') as empty_fixture,
      to_regnamespace('soldkicks_ordinary_auction_review') is null as empty_auction_scope`);
    assert.equal(identity.database,database);
    assert.equal(identity.username,'postgres');
    assert.ok(identity.version>=150000);
    assert.equal(identity.empty_fixture,true,'will not seed a nonempty database');
    assert.equal(identity.empty_auction_scope,true,'will not seed existing settlement tables');

    const observer=await connect();
    clients.push(observer);
    const confirmer=await connect();
    clients.push(confirmer);
    const relister=await connect();
    clients.push(relister);
    assert.equal(new Set(clients.map(c=>c.processID)).size,4,'test requires four distinct physical connections');

    const db={
      query:(sql,args)=>owner.query(sql,args),exec:sql=>owner.query(sql),close:async()=>{},
      async transaction(run){
        await owner.query('begin');
        try{
          const value=await run(owner);
          await owner.query('commit');
          return value;
        }catch(error){
          await owner.query('rollback');
          throw error;
        }
      },
    };
    await runOrdinaryStorefrontLedgerFixture(db,{nativeRaceCheckpoint:async ({
      schema,listing,seller,claimId,successorId,reserve,installRelistFence,
    })=>{
      const count=async (table,whereColumn=undefined,key=undefined)=>{
        const {rows:[row]}=await observer.query('select count(*)::int as n from '+table
          +(whereColumn ? ' where '+whereColumn+'=$1' : ''),whereColumn?[key]:[]);
        return row.n;
      };
      // Matches the canonical relist lock + insertion seam. A currently
      // unmigrated historical successor must not permit future confirmation.
      const successor=client=>client.query(
        'insert into public.sneaker_listings(id,seller_id,storefront_relisted_from) values($1,$2,$3)',
        [successorId,seller,listing]);
      await relister.query('begin');
      await relister.query('select id from public.sneaker_listings where id=$1 for update',[listing]);
      await successor(relister);
      await confirmer.query('begin');
      const secondConfirmation=tracked(reserve(confirmer));
      await waitForBlocker(observer,confirmer.processID,relister.processID,secondConfirmation.isFinished);
      await relister.query('commit');
      assert.deepEqual(await secondConfirmation.settled,{value:null});
      await confirmer.query('commit');
      assert.equal(await count(schema+'.storefront_confirmations'),0);
      assert.equal(await count('public.sneaker_listings','storefront_relisted_from',listing),1);

      // Remove the synthetic historical case from this throwaway database
      // before installing the relist guard. No mounted trigger is disabled.
      const deleted=await owner.query('delete from public.sneaker_listings where id=$1 and storefront_relisted_from=$2',
        [successorId,listing]);
      assert.equal(deleted.rowCount,1);
      await installRelistFence();

      await confirmer.query('begin');
      const key=await reserve(confirmer);
      assert.equal(key,'sk-storefront-test-confirm-v1:'+claimId);
      await relister.query('begin');
      const secondRelist=tracked(successor(relister));
      await waitForBlocker(observer,relister.processID,confirmer.processID,secondRelist.isFinished);
      await confirmer.query('commit');
      const {error}=await secondRelist.settled;
      assert.equal(error?.code,'55000');
      assert.match(error.message,/Resolve the original storefront winner payment before relisting/);
      await relister.query('rollback');

      assert.equal(await reserve(confirmer),key);
      assert.equal(await count(schema+'.storefront_confirmations'),1);
      assert.equal(await count('public.sneaker_listings','storefront_relisted_from',listing),0);
      assert.equal(await count(schema+'.storefront_capture_evidence'),0);
      assert.equal(await count('public.orders'),0);
    }});
  }finally{
    // Close sockets concurrently: if one failed while holding a parent lock,
    // sequential cleanup could itself block until statement timeout.
    await Promise.allSettled(clients.map(client=>client.end()));
  }
});
