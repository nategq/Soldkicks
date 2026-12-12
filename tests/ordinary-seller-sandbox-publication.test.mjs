import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {hostedOrdinarySandboxPublicationGateway,ordinarySandboxLedgerRole} from '../src/lib/ordinary-seller-sandbox-hosted.mjs';
import {ordinarySandboxExpectedOrigin} from '../src/lib/ordinary-seller-sandbox-onboarding.mjs';

const actor='52345678-1234-4000-8000-123456789101',other='52345678-1234-4000-8000-123456789102';
const host='soldkicks-abc123def-extra-a4a9.vercel.app',origin='https://'+host;
const unix=Math.floor(Date.now()/1000);
const claims={role:ordinarySandboxLedgerRole,sub:actor,aud:'authenticated',scope:'soldkicks_ordinary_sandbox',iat:unix-1,exp:unix+600};
const token=[{alg:'HS256'},claims].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.')+'.fixtureSignature';
const env={
 SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION:'enabled',SOLDKICKS_ORDINARY_SANDBOX_ONBOARDING:'enabled',
 VERCEL_ENV:'preview',STRIPE_MODE:'test',VERCEL_URL:host,VERCEL_GIT_REPO_OWNER:'nategq',VERCEL_GIT_REPO_SLUG:'Soldkicks',
 VERCEL_GIT_COMMIT_REF:'soldkicks-ordinary-sandbox-enrollment',VERCEL_GIT_COMMIT_SHA:'b'.repeat(40),
 SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'b'.repeat(40),
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
 SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_PLATFORM:'acct_1UhOA1LgC2aFSiLC',
 SOLDKICKS_ORDINARY_SANDBOX_KEY:'rk_test_0000000000000000',SOLDKICKS_ORDINARY_SANDBOX_STATE_SECRET:'s'.repeat(43),
 SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID:actor,SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT:token,
 NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixture',
};
function needed(name){return readFileSync(new URL('../supabase/release-candidates/soldkicks-ordinary-marketplace-sandbox-'+name+'.sql',import.meta.url),'utf8');}

test('trusted regenerated Preview origin uses repository/branch/SHA, never an untrusted request host; publication is default off',()=>{
 const never=()=>assert.fail('disabled transport invoked');
 const fresh={...env,VERCEL_URL:'soldkicks-def123abc-extra-a4a9.vercel.app'};
 assert.equal(ordinarySandboxExpectedOrigin(fresh),'https://'+fresh.VERCEL_URL);
 assert.equal(hostedOrdinarySandboxPublicationGateway({env:fresh,transport:never}).origin,'https://'+fresh.VERCEL_URL);
 for(const overrides of [
   {SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION:undefined},{VERCEL_ENV:'production'},{VERCEL_GIT_REPO_OWNER:'someone-else'},
   {VERCEL_GIT_REPO_SLUG:'another-project'},{VERCEL_URL:'soldkicks-abc123def-extra-a4a9.vercel.app.bad.test'},
   {VERCEL_GIT_COMMIT_SHA:'a'.repeat(40)},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
 ])assert.equal(hostedOrdinarySandboxPublicationGateway({env:{...env,...overrides},transport:never}),null);
});

test('one private fixed-price test listing requires current exact actor readiness, owned eligible photo/price/size and never touches live auction or marketplace tables',async()=>{
 const db=new PGlite();try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;create role authenticator;
   create schema soldkicks_private;create schema auth;create schema storage;
   create function auth.jwt() returns jsonb language sql stable as 'select coalesce(current_setting(''request.jwt.claims'',true),''{}'')::jsonb';
   create table public.marketplace_profiles(id uuid primary key,seller_verified boolean,stripe_account_id text,stripe_preview_account_id text);
   create table public.sneaker_listings(seller_id uuid,is_official boolean);
   create table public.live_rounds(id uuid primary key);
   create table public.orders(id uuid primary key);
   create function public.marketplace_account_is_banned(uuid) returns bool language sql immutable as 'select false';
   create function public.marketplace_user_trade_restricted(uuid) returns bool language sql immutable as 'select false';
   create table storage.buckets(id text primary key,public boolean);
   create table storage.objects(name text,bucket_id text,owner_id text,metadata jsonb,archived_at timestamptz,is_delete_marker boolean);
   insert into storage.buckets values ('ordinary-seller-fixtures',false);
  `);
  await db.exec(needed('enrollment'));
  await db.exec("set soldkicks.ordinary_sandbox_install_scope='uorfkmptxsgwdkezacyc:ordinary_sandbox_v1'");
  await db.exec(needed('rpc'));
  await db.exec(needed('publication'));
  await db.query('insert into public.marketplace_profiles values($1,false,null,null),($2,false,null,null)',[actor,other]);
  await db.query("insert into soldkicks_private.ordinary_marketplace_sandbox_allowed values($1,now()+interval '1 hour')",[actor]);
  const photo=actor+'/fixture.webp';
  const item={brand:'Fixture Sneakers',model_name:'Ordinary Test Pair',size_system:'US',footwear_sizing:'mens',
   us_size:10.5,main_color:'Black',condition:'Deadstock',box_status:'OG All',price_cents:8700,
   authenticity_attested:true,photos:[photo]};
  const transport=async(url,request)=>{
   assert.equal(url,'https://uorfkmptxsgwdkezacyc.supabase.co/rest/v1/rpc/ordinary_marketplace_sandbox_publish_v1');
   assert.equal(request.method,'POST');assert.equal(request.redirect,'error');
   assert.equal(request.headers.authorization,'Bearer '+token);
   const {p_operation,p_actor,p_item}=JSON.parse(request.body);
   await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);
   await db.exec('set role '+ordinarySandboxLedgerRole);
   try{
    const read=await db.query('select public.ordinary_marketplace_sandbox_publish_v1($1,$2,$3) as res',[p_operation,p_actor,p_item??null]);
    return Response.json(read.rows[0].res);
   }finally{await db.exec('reset role');}
  };
  const g=hostedOrdinarySandboxPublicationGateway({env,transport});
  const publish=(payload)=>g.call(actor,'publish',{p_item:payload});
  assert.equal((await publish(item)).state,'verification_required');
  await assert.rejects(g.call(other,'list'),/unavailable/);
  await db.query("insert into soldkicks_private.ordinary_marketplace_sandbox_enrollment(actor_id,created_at,account_id,readiness_checked_at) values($1,$2,$3,$2)",[actor,Date.now(),'acct_FixtureOrdinary']);
  assert.equal((await g.call(actor,'list')).state,'not_started');
  assert.equal((await publish(item)).state,'photo_unverified');
  await db.query("insert into storage.objects values($1,'ordinary-seller-fixtures',$2,'{\"mimetype\":\"image/webp\"}',null,false)",[photo,other]);
  assert.equal((await publish(item)).state,'photo_unverified');
  await db.query('update storage.objects set owner_id=$1',[actor]);
  assert.equal((await publish({...item,listing_type:'live_auction'})).state,'invalid_listing');
  assert.equal((await publish({...item,authenticity_attested:false})).state,'invalid_listing');
  assert.equal((await publish({...item,price_cents:499})).state,'invalid_listing');
  assert.equal((await publish({...item,us_size:10.25})).state,'invalid_listing');
  const posted=await publish(item);
  assert.equal(posted.state,'sandbox_published');
  assert.equal(posted.listing.checkout_available,false);
  assert.equal(posted.listing.photo_count,1);
  assert.equal(posted.listing.us_size,10.5);
  assert.equal(posted.listing.price_cents,8700);
  assert.equal(posted.listing.listing_type,'buy_now');
  assert.deepEqual(await publish(item),posted);
  assert.deepEqual(await g.call(actor,'list'),posted);
  assert.equal((await publish({...item,price_cents:9900})).state,'fixture_already_published');
  assert.deepEqual((await db.query("select (select count(*)::int from sneaker_listings) stock,(select count(*)::int from live_rounds) rounds,(select count(*)::int from orders) orders,(select count(*)::int from marketplace_profiles where seller_verified) verified")).rows[0],
   {stock:0,rounds:0,orders:0,verified:0});
  await db.exec("update storage.buckets set public=true");
  assert.equal((await g.call(actor,'list')).state,'photo_unverified');
  await db.exec('set role anon');
  await assert.rejects(db.query("select public.ordinary_marketplace_sandbox_publish_v1('list',$1)",[actor]),/permission denied/);
 }finally{await db.close();}
});

test('actual private publication route rejects a wrong host, unverified actor, auction input and a foreign photo before any RPC',async()=>{
 const slot=Symbol.for('soldkicks.ordinary.private.publication.test');
 const values={user:{id:actor,email_confirmed_at:'2026-12-12T00:00:00Z',is_anonymous:false},views:0,calls:0};
 globalThis[slot]=values;
 const wire=code=>({shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
   'const f=globalThis[Symbol.for("soldkicks.ordinary.private.publication.test")];'+code)});
 const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==='server-only')return wire('export {}');
  if(specifier==='@/lib/server')return wire('export const viewer=async()=>{f.views++;return f.user;};export const db=async()=>({auth:f.auth});');
  if(specifier==='@/lib/ordinary-seller-sandbox-onboarding.mjs')return wire(
    'export const ordinarySandboxEntryAvailable=u=>u.id==="52345678-1234-4000-8000-123456789101"&&u.emailVerified&&!u.isAnonymous;');
  if(specifier==='@/lib/ordinary-seller-sandbox-hosted.mjs')return wire(
    'export const hostedOrdinarySandboxPublicationGateway=()=>({origin:"https://soldkicks-abc123def-extra-a4a9.vercel.app",call:async()=>{f.calls++;return {state:"sandbox_published",listing:{checkout_available:false}};}});');
  if((specifier.startsWith('@/')||specifier.startsWith('.'))&&context.parentURL?.startsWith('file:')){
    const url=specifier.startsWith('@/')?new URL('../src/'+specifier.slice(2),import.meta.url):new URL(specifier,context.parentURL);
    for(const candidate of [url,new URL(url.href+'.ts'),new URL(url.href+'.mjs')])if(!candidate.pathname.endsWith('/')&&existsSync(fileURLToPath(candidate)))
      return {shortCircuit:true,url:candidate.href};
  }
  return next(specifier,context);
 }});
 try{
  const {ordinarySandboxRequestActorSession}=await import('../src/lib/ordinary-sandbox-actor-session.ts');
  let reads=0;
  const cookieToken='fixture.auth.token', verifiedClaims={sub:actor,is_anonymous:false};
  values.auth={
   getSession:async()=>{reads++;return {data:{session:{access_token:cookieToken,user:{id:actor}}}};},
   getUser:async input=>{assert.equal(input,cookieToken);return {data:{user:values.user}};},
   getClaims:async input=>{assert.equal(input,cookieToken);return {data:{claims:verifiedClaims}};},
  };
  const loadActor=ordinarySandboxRequestActorSession();
  assert.equal(reads,0);
  const session=await loadActor();
  assert.equal(session.actor,actor);assert.equal(session.token,cookieToken);
  assert.equal(await loadActor(),session);assert.equal(reads,1);
  verifiedClaims.sub=other;assert.equal(await ordinarySandboxRequestActorSession()(),null);verifiedClaims.sub=actor;
  const route=await import('../src/app/api/stripe/ordinary-seller-sandbox/publication/route.ts');
  const body={brand:'Fixture',model_name:'Fixture Pair',size_system:'US',footwear_sizing:'mens',us_size:10.5,
    main_color:'Black',condition:'Deadstock',box_status:'OG All',price_cents:8700,authenticity_attested:true,photos:[actor+'/one.jpg']};
  const request=(item=body,base=origin,ref=origin)=>new Request(base+'/api/stripe/ordinary-seller-sandbox/publication',
    {method:'POST',headers:{origin:ref,'content-type':'application/json'},body:JSON.stringify(item)});
  assert.equal((await route.POST(request(body,'https://spoofed.test'))).status,404);
  assert.equal((await route.POST(request(body,origin,'https://spoofed.test'))).status,404);
  assert.equal(values.views,0);
  values.user.email_confirmed_at=null;
  assert.equal((await route.POST(request())).status,404);
  values.user.email_confirmed_at='2026-12-12T00:00:00Z';
  assert.equal((await route.POST(request({...body,listing_type:'live_auction'}))).status,400);
  assert.equal((await route.POST(request({...body,photos:[other+'/one.jpg']}))).status,400);
  assert.equal(values.calls,0);
  assert.equal((await route.POST(request())).status,201);
  assert.equal(values.calls,1);
 }finally{hooks.deregister();delete globalThis[slot];}
});
