import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {hostedOrdinarySandboxHandler,ordinarySandboxLedgerRole} from '../src/lib/ordinary-seller-sandbox-hosted.mjs';
import {ordinarySandboxEntryAvailable,ordinarySandboxScope} from '../src/lib/ordinary-seller-sandbox-onboarding.mjs';

const actor='12345678-1234-4000-8000-123456789101',other='12345678-1234-4000-8000-123456789102';
const host='soldkicks-abc123def-extra-a4a9.vercel.app',origin='https://'+host,base='/api/stripe/ordinary-seller-sandbox';
const platform='acct_1UhOA1LgC2aFSiLC',accountId='acct_OrdinaryFixture1';
const claims={role:ordinarySandboxLedgerRole,sub:actor,aud:'authenticated',scope:'soldkicks_ordinary_sandbox',
 iat:Math.floor(Date.now()/1000)-1,exp:Math.floor(Date.now()/1000)+600};
const token=(fields=claims)=>[
 Buffer.from(JSON.stringify({alg:'HS256'})).toString('base64url'),
 Buffer.from(JSON.stringify(fields)).toString('base64url'),'fixtureSignature',
].join('.');
const env={
 SOLDKICKS_ORDINARY_SANDBOX_ONBOARDING:'enabled',VERCEL_ENV:'preview',STRIPE_MODE:'test',VERCEL_URL:host,
 VERCEL_GIT_REPO_OWNER:'nategq',VERCEL_GIT_REPO_SLUG:'Soldkicks',VERCEL_GIT_COMMIT_REF:'soldkicks-ordinary-sandbox-enrollment',VERCEL_GIT_COMMIT_SHA:'b'.repeat(40),
 SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'b'.repeat(40),
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_PLATFORM:platform,
 SOLDKICKS_ORDINARY_SANDBOX_KEY:'rk_test_0000000000000000',SOLDKICKS_ORDINARY_SANDBOX_STATE_SECRET:'s'.repeat(43),
 SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID:actor,SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT:token(),
 NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixture',
};
const status=()=>new Request(origin+base+'/status');
const start=()=>new Request(origin+base+'/start',{method:'POST',headers:{origin,'content-type':'application/json'},
 body:JSON.stringify({consent:ordinarySandboxScope,country:'US'})});
const result=async r=>(await r.json()).state;

test('hosted wiring refuses mismatched trust scope, production and general-purpose runtime credentials before I/O',async()=>{
 const never=()=>assert.fail('network or auth lookup unexpectedly attempted');
 const variants=[{}, {...env,VERCEL_ENV:'production'}, {...env,NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_secret_forbidden'},
  {...env,SUPABASE_SERVICE_ROLE_KEY:env.SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT},
  {...env,SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT:token({...claims,role:'service_role'})},
  {...env,SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT:token({...claims,sub:other})},
  {...env,SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT:token({...claims,exp:claims.iat+3601})}];
 assert.equal(ordinarySandboxEntryAvailable({id:actor,emailVerified:true,isAnonymous:false},env),true);
 assert.equal(ordinarySandboxEntryAvailable({id:actor,emailVerified:true},env),false);
 for(const variant of variants){
  const h=hostedOrdinarySandboxHandler({env:variant,viewer:never,stripeFactory:never,transport:never});
  assert.equal((await h(status())).status,404);
 }
});

test('hosted Sandbox HTTP adapter and scoped PostgREST procedure verify only the dedicated seller; neutral return cannot manufacture readiness',async()=>{
 const db=new PGlite();try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;create role authenticator;
   create schema soldkicks_private;create schema auth;
   create function auth.jwt() returns jsonb language sql stable as
     'select coalesce(current_setting(''request.jwt.claims'',true),''{}'')::jsonb';
   create table public.marketplace_profiles(id uuid primary key,seller_verified boolean,stripe_account_id text,stripe_preview_account_id text);
   create table public.sneaker_listings(seller_id uuid,is_official boolean);
   create function public.marketplace_account_is_banned(uuid) returns bool language sql immutable as 'select false';
   create function public.marketplace_user_trade_restricted(uuid) returns bool language sql immutable as 'select false';
  `);
  const candidate=(file)=>readFileSync(new URL('../supabase/release-candidates/'+file,import.meta.url),'utf8');
  await db.exec(candidate('soldkicks-ordinary-marketplace-sandbox-enrollment.sql'));
  await db.exec("set soldkicks.ordinary_sandbox_install_scope='uorfkmptxsgwdkezacyc:ordinary_sandbox_v1'");
  await db.exec(candidate('soldkicks-ordinary-marketplace-sandbox-rpc.sql'));
  await db.query('insert into public.marketplace_profiles values($1,false,null,null),($2,false,null,null)',[actor,other]);
  await db.query("insert into soldkicks_private.ordinary_marketplace_sandbox_allowed values($1,now()+interval '1 hour')",[actor]);
  const operations=[];
  const transport=async(url,request)=>{
   assert.equal(url,'https://uorfkmptxsgwdkezacyc.supabase.co/rest/v1/rpc/ordinary_marketplace_sandbox_v1');
   assert.equal(request.redirect,'error');
   assert.equal(request.headers.authorization,'Bearer '+token());
   const body=JSON.parse(request.body);operations.push(body.p_operation);
   await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);
   await db.exec('set role '+ordinarySandboxLedgerRole);
   try{
    const keys=['p_operation','p_actor','p_account','p_request','p_nonce','p_expires','p_now'];
    const value=(await db.query('select public.ordinary_marketplace_sandbox_v1($1,$2,$3,$4,$5,$6,$7) as result',
     keys.map(k=>body[k]??null))).rows[0].result;
    return Response.json(value);
   }finally{await db.exec('reset role');}
  };
  let user={id:actor,emailVerified:true,isAnonymous:false},connected;
  const stripe={
   accounts:{
    retrieve:async(id)=>id?connected:{id:platform,livemode:false},
    create:async params=>{connected={...params,type:'standard',id:accountId,livemode:false};return connected;},
   },
   accountLinks:{create:async()=>({url:'https://connect.stripe.com/setup/fixture'})},
  };
  const handle=hostedOrdinarySandboxHandler({env,viewer:async()=>user,stripeFactory:()=>stripe,transport});
  assert.equal(await result(await handle(status())),'not_started');
  user={...user,id:other}; assert.equal((await handle(status())).status,404); user={...user,id:actor};
  const started=await handle(start()); assert.equal(await result(started),'continue_on_stripe');
  assert.equal(await result(await handle(status())),'requirements_pending');
  const forged=await handle(new Request(origin+base+'/return?status=sandbox_verified'));
  assert.equal(forged.status,404);
  const supplied=started.headers.get('set-cookie').split(';')[0];
  connected={...connected,charges_enabled:true,payouts_enabled:true,details_submitted:true,
   capabilities:{card_payments:'active',transfers:'active'},requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}};
  const callback=await handle(new Request(origin+base+'/return',{headers:{cookie:supplied}}));
  assert.equal(callback.status,303);assert.equal(callback.headers.get('location'),origin+'/sell/ordinary-sandbox?stripe=returned');
  assert.equal(await result(await handle(status())),'sandbox_verified');
  assert.equal(operations.filter(x=>x==='complete').length,1);
  await db.query("delete from soldkicks_private.ordinary_marketplace_sandbox_allowed where actor_id=$1",[actor]);
  assert.equal((await handle(status())).status,404);
  await db.exec('set role anon');
  await assert.rejects(db.query("select public.ordinary_marketplace_sandbox_v1('eligible',$1)",[actor]),/permission denied/);
 }finally{await db.close();}
});
