import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const schema='soldkicks_ordinary_beta_review';
const owner='70000000-0000-4000-8000-000000000001',other='70000000-0000-4000-8000-000000000002';
const request='70000000-0000-4000-8000-000000000003',next='70000000-0000-4000-8000-000000000004';

test('only the pinned verified owner can tighten Sandbox caps and pause intake, with one atomic audit',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create role beta_owner_runner;
      create schema auth;
      create table auth.users(id uuid primary key,email_confirmed_at timestamptz,is_anonymous boolean not null);
      create function auth.uid() returns uuid language sql stable as
        $$select nullif(current_setting('soldkicks_fixture.verified_subject',true),'')::uuid$$;
      create schema ${schema};
      create table ${schema}.controls(
        livemode boolean primary key check(not livemode),intake_open boolean not null,revision bigint not null,
        max_sellers integer not null,max_order_cents integer not null,max_seller_open integer not null,
        max_platform_open_cents integer not null
      );
      insert into ${schema}.controls values(false,true,7,3,25000,1,75000);
      revoke all on schema ${schema} from public,anon,authenticated,service_role;
    `);
    await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-ordinary-buy-now-beta-owner-controls.sql',import.meta.url),'utf8'));
    await db.query('insert into auth.users values($1,clock_timestamp(),false),($2,clock_timestamp(),false)',[owner,other]);
    await db.query('insert into '+schema+'.policy_owner(user_id) values($1)',[owner]);
    // Fixture-only gateway: emulate a server-verified JWT subject without storing one.
    const subject=(value)=>db.query("select set_config('soldkicks_fixture.verified_subject',$1,false)",[value]);
    const change=(args=[request,0,2,20000,40000,'risk_review'])=>db.query(
      'select '+schema+'.pause_and_set_limits($1,$2,$3,$4,$5,$6)::int as version',args);
    for(const role of ['anon','authenticated','service_role','beta_owner_runner']){
      await subject(owner);
      await db.exec('set role '+role);
      await assert.rejects(change(),{code:'42501'});
      await db.exec('reset role');
    }
    await db.exec(`grant usage on schema ${schema} to beta_owner_runner;
      grant execute on function ${schema}.pause_and_set_limits(uuid,bigint,integer,integer,integer,text) to beta_owner_runner;`);
    await db.exec('set role beta_owner_runner');
    for(const actor of ['',other]){await subject(actor);await assert.rejects(change(),{code:'42501'});}
    await subject(owner);
    await assert.rejects(db.exec('update '+schema+'.controls set intake_open=true'),{code:'42501'});
    await assert.rejects(db.exec('select * from '+schema+'.policy_audit'),{code:'42501'});
    await assert.rejects(change([request,0,4,20000,40000,'risk_review']),/Invalid/);
    await assert.rejects(change([request,0,2,25001,40000,'risk_review']),/Invalid/);
    assert.equal((await change()).rows[0].version,1);
    assert.equal((await change()).rows[0].version,1);
    await assert.rejects(change([request,0,1,20000,40000,'risk_review']),/Conflicting/);
    await assert.rejects(change([next,0,2,15000,35000,'risk_review']),/Stale/);
    await db.exec('reset role');
    const settings=(await db.query('select * from '+schema+'.controls')).rows[0];
    assert.equal(settings.intake_open,false);
    assert.equal(settings.max_order_cents,20000);
    const audit=(await db.query('select actor_id,reason,before_limits,after_limits from '+schema+'.policy_audit')).rows;
    assert.equal(audit.length,1);
    assert.equal(audit[0].actor_id,owner);
    assert.equal(audit[0].before_limits.intake_open,true);
    assert.equal(audit[0].after_limits.intake_open,false);
    const impossibleAudit=`create function ${schema}.reject_local_audit() returns trigger language plpgsql
      as $$begin raise exception 'fixture cannot write audit'; end$$;
      create trigger force_audit_rollback before insert on ${schema}.policy_audit
      for each row execute function ${schema}.reject_local_audit();`;
    await db.exec(impossibleAudit);
    await db.exec('set role beta_owner_runner');
    await assert.rejects(change([next,1,1,10000,10000,'risk_review']),/fixture cannot write audit/);
    await db.exec('reset role');
    assert.equal((await db.query('select max_order_cents as n from '+schema+'.controls')).rows[0].n,20000);
    await db.query('update auth.users set is_anonymous=true where id=$1',[owner]);
    await db.exec('set role beta_owner_runner');
    await assert.rejects(change([next,1,2,15000,35000,'risk_review']),{code:'42501'});
  }finally{await db.close();}
});
