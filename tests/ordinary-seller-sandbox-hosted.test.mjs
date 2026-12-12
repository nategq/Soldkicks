import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {hostedOrdinarySandboxHandler,hostedOrdinarySandboxPublicationGateway,ordinarySandboxLedgerRole} from '../src/lib/ordinary-seller-sandbox-hosted.mjs';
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

for(const native of [false,true])test((native?'native actor session: ':'legacy scoped token: ')+'hosted Sandbox HTTP adapter and scoped PostgREST procedure verify only the dedicated seller; neutral return cannot manufacture readiness',async()=>{
 const db=new PGlite({extensions:{pgcrypto}});try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;create role authenticator;
   create schema soldkicks_private;create schema auth;
   create schema storage;create schema vault;create schema extensions;create extension pgcrypto with schema extensions;
   create table vault.decrypted_secrets(name text,decrypted_secret text);
   create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   create table storage.objects(name text,bucket_id text,owner_id text,metadata jsonb,archived_at timestamptz,is_delete_marker boolean);
   create table auth.users(id uuid primary key,email_confirmed_at timestamptz);
   alter table storage.objects enable row level security;
   grant usage on schema storage to authenticated,anon;
   grant select,insert,update,delete on storage.objects to authenticated,anon;
   create policy permissive_baseline on storage.objects for all to authenticated,anon using(true) with check(true);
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
  const edge=native?{...env,SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT:undefined,SOLDKICKS_ORDINARY_SANDBOX_ACTOR_SESSION_MODE:'enabled',
    SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC:'h'.repeat(43),SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION:'enabled'}:env;
  const actual=native?{...claims,role:'authenticated',is_anonymous:false,iss:'https://uorfkmptxsgwdkezacyc.supabase.co/auth/v1',session_id:other}:claims;
  const verifiedSession=async()=>({actor,emailVerified:true,anonymous:false,claims:actual,token:token(actual)});
  let lastProof;
  if(native){
   await db.exec(candidate('soldkicks-ordinary-marketplace-sandbox-publication.sql'));
   await db.exec(candidate('soldkicks-ordinary-sandbox-actor-proof.sql'));
   await db.exec(candidate('soldkicks-ordinary-sandbox-actor-dispatch.sql'));
   await db.query("insert into vault.decrypted_secrets values('soldkicks_ordinary_actor_hmac_v1',$1)",[edge.SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC]);
   await db.query("insert into soldkicks_private.ordinary_sandbox_actor_proof_release values($1,$2,$3,now()+interval '1 hour')",[actor,origin,edge.VERCEL_GIT_COMMIT_SHA]);
   await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);
   await db.exec('set role '+ordinarySandboxLedgerRole);
   assert.equal((await db.query("select public.ordinary_marketplace_sandbox_v1('eligible',$1) as allowed",[actor])).rows[0].allowed,false);
   await db.exec('reset role');
  }
  if(native){
   await db.exec(candidate('soldkicks-ordinary-sandbox-private-photos.sql'));
   await db.query('insert into auth.users values ($1,now()),($2,now())',[actor,other]);
  }
  const dispatch=native?'ordinary_sandbox_actor_dispatch_v1':'ordinary_marketplace_sandbox_v1';
  const operations=[];
  const transport=async(url,request)=>{
   assert.equal(url,'https://uorfkmptxsgwdkezacyc.supabase.co/rest/v1/rpc/'+dispatch);
   assert.equal(request.redirect,'error');
   assert.equal(request.headers.authorization,'Bearer '+token(actual));
   const body=JSON.parse(request.body);operations.push(body.p_operation);
   await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(actual)]);
   await db.exec('set role '+actual.role);
   try{
    const keys=native?['p_actor','p_origin','p_attestation','p_method','p_operation','p_expires','p_nonce','p_body','p_signature']:['p_operation','p_actor','p_account','p_request','p_nonce','p_expires','p_now'];
    const value=(await db.query(('select public.'+dispatch+'('+keys.map((_,i)=>'$'+(i+1)).join(',')+') as result'),
     keys.map(k=>body[k]??null))).rows[0].result;
    lastProof=request;return Response.json(value);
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
  const handle=request=>hostedOrdinarySandboxHandler({env:edge,request,verifiedSession,viewer:async()=>user,stripeFactory:()=>stripe,transport})(request);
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
  if(native){
   const saved=lastProof;
   assert.equal(await (await transport('https://uorfkmptxsgwdkezacyc.supabase.co/rest/v1/rpc/'+dispatch,saved)).json(),false);
   const path=actor+'/photo-1.webp';
   const upload=(path,owner)=>db.query("insert into storage.objects values($1,'ordinary-seller-fixtures',$2,$3,null,false)",[path,owner,{mimetype:'image/webp'}]);
   await db.exec('set role authenticated');
   await assert.rejects(upload(actor+'/photo-9.webp',actor),/row-level security/);
   await assert.rejects(upload(other+'/photo-1.webp',other),/row-level security/);
   assert.equal((await db.query("select public.ordinary_sandbox_fixture_photo_allowed_v1('ordinary-seller-fixtures',$1,$2) ok",[path,actor])).rows[0].ok,true);
   await upload(path,actor);
   assert.equal((await db.query("update storage.objects set metadata='{}'")).affectedRows,0);
   assert.equal((await db.query('delete from storage.objects')).affectedRows,0);
   await db.exec('reset role;set role anon');
   assert.equal((await db.query('select count(*) as n from storage.objects')).rows[0].n,0);
   await db.exec('reset role');
   const item={brand:'Fixture Sneakers',model_name:'Ordinary Test Pair',size_system:'US',footwear_sizing:'mens',
    us_size:10.5,main_color:'Black',condition:'Deadstock',box_status:'OG All',price_cents:8700,authenticity_attested:true,photos:[path]};
   const fixture=(operation,payload={},who=actor)=>{
    const read=operation==='list', request=new Request(origin+base+'/publication',read?{}:{method:'POST',headers:{origin}});
    return hostedOrdinarySandboxPublicationGateway({env:edge,request,verifiedSession,transport}).call(who,operation,payload);
   };
   assert.deepEqual(await fixture('list'),{state:'not_started'});
   const first=await fixture('publish',{p_item:item});
   assert.equal(first.state,'sandbox_published');assert.equal(first.listing.revision,1);assert.equal(first.listing.checkout_available,false);
   assert.deepEqual(await fixture('list'),first);
   await assert.rejects(fixture('list',{},other),/unavailable/);
   const firstVersion={p_id:first.listing.id,p_revision:1};
   assert.equal((await fixture('edit',{...firstVersion,p_item:{...item,photos:[other+'/nope.webp']}})).state,'photo_unverified');
   const edited=await fixture('edit',{...firstVersion,p_item:{...item,price_cents:9200}});
   assert.equal(edited.listing.revision,2);assert.equal(edited.listing.price_cents,9200);
   assert.equal((await fixture('remove',firstVersion)).state,'fixture_conflict');
   assert.equal((await fixture('remove',{...firstVersion,p_revision:2})).state,'sandbox_removed');
   assert.deepEqual(await fixture('list'),{state:'not_started'});
   assert.equal((await fixture('remove',{...firstVersion,p_revision:2})).state,'fixture_conflict');
   const restored=await fixture('publish',{p_item:item});
   assert.equal(restored.listing.id,first.listing.id);assert.equal(restored.listing.revision,4);
   assert.equal((await db.query('select count(*) as n from public.sneaker_listings')).rows[0].n,0);
  }
  await db.query("update soldkicks_private.ordinary_marketplace_sandbox_allowed set expires_at=now()-interval '1 second' where actor_id=$1",[actor]);
  assert.equal((await handle(status())).status,404);
  await db.exec('set role anon');
  await assert.rejects(db.query("select public.ordinary_marketplace_sandbox_v1('eligible',$1)",[actor]),/permission denied/);
 }finally{await db.close();}
});

