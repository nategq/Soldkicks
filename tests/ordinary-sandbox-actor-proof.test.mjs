import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {issueOrdinarySandboxActorProof} from '../src/lib/ordinary-sandbox-actor-proof.mjs';

const actor='52345678-1234-4000-8000-123456789101',other='52345678-1234-4000-8000-123456789102';
const host='soldkicks-abc123def-extra-a4a9.vercel.app',origin='https://'+host,base='/api/stripe/ordinary-seller-sandbox';
const sessionId='52345678-1234-4000-8000-123456789103';
const now=Date.now(),at=Math.floor(now/1000);
const env={
 SOLDKICKS_ORDINARY_SANDBOX_ACTOR_SESSION_MODE:'enabled',SOLDKICKS_ORDINARY_SANDBOX_ONBOARDING:'enabled',
 VERCEL_ENV:'preview',STRIPE_MODE:'test',VERCEL_URL:host,VERCEL_GIT_REPO_OWNER:'nategq',VERCEL_GIT_REPO_SLUG:'Soldkicks',
 VERCEL_GIT_COMMIT_REF:'soldkicks-ordinary-sandbox-enrollment',VERCEL_GIT_COMMIT_SHA:'b'.repeat(40),
 SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'b'.repeat(40),NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
 SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_PLATFORM:'acct_1UhOA1LgC2aFSiLC',SOLDKICKS_ORDINARY_SANDBOX_KEY:'rk_test_0000000000000000',
 SOLDKICKS_ORDINARY_SANDBOX_STATE_SECRET:'s'.repeat(43),SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC:'h'.repeat(43),
 SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID:actor,
};
const session={actor,emailVerified:true,anonymous:false,token:'fixture.header.signature',claims:{sub:actor,session_id:sessionId,
  role:'authenticated',aud:'authenticated',is_anonymous:false,iss:'https://uorfkmptxsgwdkezacyc.supabase.co/auth/v1',exp:at+600}};
const issue=(overrides={})=>issueOrdinarySandboxActorProof({env,request:new Request(origin+base+'/publication',{method:'POST',headers:{origin}}),
 operation:'publish',payload:{item:'fixture-only'},verifiedSession:async()=>session,now:()=>now,...overrides});

test('alternate issuance requires exact Sandbox/project, real actor-owned verified session and distinct purpose secret; old mode refuses coexistence',async()=>{
 const never=()=>assert.fail('closed route tried to read a session');
 for(const delta of [{VERCEL_ENV:'production'},{VERCEL_GIT_REPO_OWNER:'wrong-owner'},{SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT:'disabled-required'},
  {SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC:env.SOLDKICKS_ORDINARY_SANDBOX_STATE_SECRET},{SOLDKICKS_ORDINARY_SANDBOX_ACTOR_SESSION_MODE:undefined}]){
  assert.equal(await issue({env:{...env,...delta},verifiedSession:never}),null);
 }
 assert.equal(await issue({operation:'list',verifiedSession:never}),null);
 assert.equal(await issue({verifiedSession:async()=>({...session,claims:{...session.claims,sub:other}})}),null);
 assert.equal(await issue({verifiedSession:async()=>({...session,claims:{...session.claims,exp:at}})}),null);
 assert.equal(await issue({verifiedSession:async()=>({...session,emailVerified:false})}),null);
 assert.equal((await issue()).proof.operation,'publish');
});

test('Postgres proof requires identity, exact deployment, method, operation and payload; consumes nonce once, no public grants',async()=>{
 const db=new PGlite({extensions:{pgcrypto}});
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create schema extensions;create extension pgcrypto with schema extensions;
   create schema soldkicks_private;create schema auth;create schema vault;
   create function auth.jwt() returns jsonb language sql stable as 'select coalesce(current_setting(''request.jwt.claims'',true),''{}'')::jsonb';
   create table vault.decrypted_secrets(name text,decrypted_secret text);
   create table soldkicks_private.ordinary_marketplace_sandbox_allowed(actor_id uuid primary key,expires_at timestamptz);
   set soldkicks.ordinary_sandbox_install_scope='uorfkmptxsgwdkezacyc:ordinary_sandbox_v1';`);
  await db.exec(readFileSync(new URL('../supabase/release-candidates/soldkicks-ordinary-sandbox-actor-proof.sql',import.meta.url),'utf8'));
  await db.query("insert into vault.decrypted_secrets values('soldkicks_ordinary_actor_hmac_v1',$1)",[env.SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC]);
  await db.query("insert into soldkicks_private.ordinary_marketplace_sandbox_allowed values($1,now()+interval '1 hour')",[actor]);
  await db.query("insert into soldkicks_private.ordinary_sandbox_actor_proof_release values($1,$2,$3,now()+interval '1 hour')",[actor,origin,env.VERCEL_GIT_COMMIT_SHA]);
  const claims=async(fields)=>db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(fields)]);
  const proof=(await issue()).proof;
  const sql='select soldkicks_private.consume_ordinary_sandbox_actor_proof($1,$2,$3,$4,$5,$6,$7,$8,$9) as accepted';
  const consume=async(fields)=>{const v={...proof,...fields};return (await db.query(sql,
   [v.actor,v.origin,v.attestation,v.method,v.operation,v.expires,v.nonce,v.body,v.signature])).rows[0].accepted;};
  await claims({...session.claims,sub:other});assert.equal(await consume({}),false);
  await claims({...session.claims,session_id:other});assert.equal(await consume({}),false);
  await claims(session.claims);
  for(const delta of [{attestation:'c'.repeat(40)},{expires:at-1},{operation:'bind'},{method:'GET'},{body:'{"item":"tampered"}'},
    {origin:'https://untrusted.test'},{nonce:other},{signature:'a'.repeat(64)}])assert.equal(await consume(delta),false);
  assert.deepEqual(await Promise.all([consume({}),consume({})]),[true,false]);
  assert.equal((await db.query('select count(*) as n from soldkicks_private.ordinary_sandbox_actor_proof_nonce')).rows[0].n,1);
  await db.exec('set role authenticated');
  await assert.rejects(consume({}),/permission denied/);
 }finally{await db.close();}
});