import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {ordinarySandboxOnboarding,ordinarySandboxScope} from '../src/lib/ordinary-seller-sandbox-onboarding.mjs';
import {ordinarySandboxLedger} from '../src/lib/ordinary-seller-sandbox-ledger.mjs';
const host='soldkicks-123456789-extra-a4a9.vercel.app',origin='https://'+host;
const actor='12345678-1234-4000-8000-123456789101';
const id='acct_FixtureOrdinary1',platform='acct_1UhOA1LgC2aFSiLC';
const route='/api/stripe/ordinary-seller-sandbox';
const secret='a'.repeat(43);
const environment={
 SOLDKICKS_ORDINARY_SANDBOX_ONBOARDING:'enabled',VERCEL_ENV:'preview',STRIPE_MODE:'test',VERCEL_URL:host,
 VERCEL_GIT_REPO_OWNER:'nategq',VERCEL_GIT_REPO_SLUG:'Soldkicks',VERCEL_GIT_COMMIT_REF:'soldkicks-ordinary-sandbox-enrollment',VERCEL_GIT_COMMIT_SHA:'b'.repeat(40),
 SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'b'.repeat(40),
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_PLATFORM:platform,
 SOLDKICKS_ORDINARY_SANDBOX_KEY:'rk_test_0000000000000000',SOLDKICKS_ORDINARY_SANDBOX_STATE_SECRET:secret,
 SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID:actor,
};
const start=({base=origin,ref=origin,data={consent:ordinarySandboxScope,country:'US'}}={})=>
 new Request(base+route+'/start',{method:'POST',headers:{origin:ref,'content-type':'application/json'},body:JSON.stringify(data)});
const returned=(value,base=origin)=>new Request(base+route+'/return',{headers:{cookie:value}});
const cookie=r=>r.headers.get('set-cookie')?.split(';')[0];
const state=async r=>(await r.json()).state;

test('disabled, production, wrong sandbox/commit/branch or secret overlap never reach any integrations',async()=>{
 const variations=[{},{...environment,VERCEL_ENV:'production'},{...environment,STRIPE_MODE:'live'},
  {...environment,NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
  {...environment,SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'f'.repeat(40)},{...environment,VERCEL_GIT_COMMIT_REF:'main'},
  {...environment,SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:environment.SOLDKICKS_ORDINARY_SANDBOX_KEY},
  {...environment,SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID:'19ea7346-52ca-45c4-a575-f898fd04ed5d'}];
 const unused=()=>assert.fail('strict-off configuration touched an integration');
 for(const env of variations){
   const handle=ordinarySandboxOnboarding({env,viewer:unused,mayEnroll:unused,stripeFactory:unused,
    ledger:{reserve:unused,bind:unused,issue:unused,consume:unused,complete:unused}});
   assert.equal((await handle(start())).status,404);
 }
});

test('actual isolated Postgres ledger: attest the correct provider before create; signed return validates readiness and cannot replay',async()=>{
 const db=new PGlite();try{
 await db.exec('create role anon; create role authenticated; create role service_role; create schema soldkicks_private;');
 await db.exec(readFileSync(new URL('../supabase/release-candidates/soldkicks-ordinary-marketplace-sandbox-enrollment.sql',import.meta.url),'utf8'));
 const ledger=ordinarySandboxLedger(db),calls=[];
 const model={fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}};
 let user={id:actor,emailVerified:true,isAnonymous:false},allowed=true, tenant=platform,at=Date.UTC(2026,11,12),connected;
 const stripe={
  accounts:{
   retrieve:async(account)=>{calls.push(account??'platform');return account?connected:{id:tenant,livemode:false};},
   create:async (args,options)=>{calls.push('account');assert.deepEqual(args.controller,model);
    assert.equal(args.metadata.soldkicks_ordinary_scope,ordinarySandboxScope);
    assert.equal(args.metadata.soldkicks_direct_scope,undefined);assert.equal(args.metadata.profile_id,actor);
    assert.match(options.idempotencyKey,/^sk-ordinary-test-v1-/);
    connected={id,country:'US',type:'none',controller:model,metadata:args.metadata,livemode:false};return connected;},
  },
  accountLinks:{create:async input=>{calls.push('link');assert.deepEqual(input,{account:id,type:'account_onboarding',
  refresh_url:origin+'/sell/ordinary-sandbox',return_url:origin+route+'/return'});return {url:'https://connect.stripe.com/setup/test_fixture'};}},
 };
 const handle=ordinarySandboxOnboarding({env:environment,viewer:async()=>user,mayEnroll:async()=>allowed,ledger,now:()=>at,
  stripeFactory:key=>{assert.equal(key,environment.SOLDKICKS_ORDINARY_SANDBOX_KEY);return stripe;}});
 assert.equal((await handle(start({ref:'https://wrong.test'}))).status,404);
 assert.equal((await handle(start({data:{consent:ordinarySandboxScope,country:'CA'}}))).status,400);
 user={...user,emailVerified:false};assert.equal((await handle(start())).status,404);
 user={...user,emailVerified:true};
 allowed=false;assert.equal((await handle(start())).status,404);allowed=true;
 assert.equal(calls.length,0);
 tenant='acct_FixtureWrong';
 assert.equal(await state(await handle(start())),'platform_unverified');
 assert.equal((await db.query('select * from soldkicks_private.ordinary_marketplace_sandbox_enrollment')).rows.length,0);
 tenant=platform;
 const first=await handle(start());
 assert.equal(first.status,200);assert.match(first.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Lax/);
 assert.equal((await first.json()).url,'https://connect.stripe.com/setup/test_fixture');
 const firstCookie=cookie(first);
 assert.equal((await handle(returned(firstCookie+'; '+firstCookie))).status,409);
 const tampered=firstCookie.replace(/\.(?=[a-zA-Z0-9_-]{43}$)(.)/,(_,ch)=>'.'+(ch==='A'?'B':'A'));
 assert.equal((await handle(returned(tampered))).status,409);
 assert.equal(await state(await handle(returned(firstCookie))),'requirements_pending');
 const readsBefore=calls.length;
 assert.equal((await handle(returned(firstCookie))).status,409);
 assert.equal(calls.length,readsBefore);
 const second=cookie(await handle(start()));
 connected={...connected,charges_enabled:true,payouts_enabled:true,details_submitted:true,
  capabilities:{card_payments:'active',transfers:'active'},requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}};
 connected.country='CA';
 assert.equal(await state(await handle(returned(second))),'binding_unverified');
 connected.country='US';
 const third=cookie(await handle(start()));
 const outcomes=await Promise.all([handle(returned(third)),handle(returned(third))]);
 assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
 assert.equal(await state(outcomes.find(r=>r.status===200)),'sandbox_verified');
 assert.equal(calls.filter(x=>x==='account').length,1);
 assert.equal((await db.query('select account_id,readiness_checked_at from soldkicks_private.ordinary_marketplace_sandbox_enrollment')).rows[0].account_id,id);
 const expired=cookie(await handle(start()));
 at+=600000;
 assert.equal((await handle(returned(expired))).status,409);
 await db.exec('set role anon');
 await assert.rejects(db.query('select * from soldkicks_private.ordinary_marketplace_sandbox_enrollment'),/permission denied/);
 }finally{await db.close();}
});
