import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import Stripe from 'stripe';

const libRoot=new URL('../src/lib/',import.meta.url);
const hooks=registerHooks({resolve(spec,ctx,next){
  const modules=['./ordinary-buy-now-payments','./ordinary-buy-now-onboarding',
    './ordinary-storefront-preview-attestation','./ordinary-auction-preflight','./ordinary-beta-shipping'];
  if(spec==='server-only'&&ctx.parentURL?.startsWith(libRoot.href))
    return {url:'data:text/javascript,export {}',shortCircuit:true};
  return next(ctx.parentURL?.startsWith(libRoot.href)&&modules.includes(spec)?spec+'.ts':spec,ctx);
}});
const {verifyOrdinaryLiveSandboxSeller}=await import('../src/lib/ordinary-live-sandbox-seller-read.ts');
const {readOrdinaryStorefrontProtectedPreview}=await import('../src/lib/ordinary-storefront-preview-attestation.ts');
const {expressEnrollmentParams,ordinaryAccountIncludes}=await import('../src/lib/ordinary-buy-now-payments.ts');
const {ordinaryTermsVersion}=await import('../src/lib/ordinary-buy-now-onboarding.ts');
hooks.deregister();

const seller='10000000-0000-4000-8000-000000000001';
const account='acct_fixtureSandbox';
const platform='acct_1UhOA1LgC2aFSiLC';
const enrolled=expressEnrollmentParams(seller,'ignored@example.test');
const key='rk_test_'+('V'.repeat(28));
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-auction-review',
  ORDINARY_AUCTION_PREFLIGHT:'1',STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  VERCEL_PROJECT_ID:'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx',VERCEL_DEPLOYMENT_ID:'dpl_1234567890abcdefghijklm',
  VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),VERCEL_URL:'soldkicks-fixture-extra-a4a9.vercel.app',
  ORDINARY_LIVE_SANDBOX_ACCOUNT_VERIFY:'1',SOLDKICKS_ORDINARY_LIVE_SANDBOX_ACCOUNT_KEY:key};
const pin={lane:'ordinary_live_room',sellerId:seller,sellerAccountId:account,platformId:platform,livemode:false,
  binding:{user_id:seller,stripe_account_id:account,ready:true,livemode:false,terms_version:ordinaryTermsVersion}};
const providerSeller={id:account,object:'v2.core.account',livemode:false,dashboard:'express',closed:false,
  applied_configurations:['merchant'],identity:{country:'us'},defaults:enrolled.defaults,metadata:enrolled.metadata,
  requirements:{entries:[]},configuration:{merchant:{capabilities:{card_payments:{status:'active'},
    stripe_balance:{payouts:{status:'active'}}}}}};

function harness({readPlatform={id:platform,object:'account'},readSeller=providerSeller,exists=true}={}) {
  const calls=[];
  const attestations=[];
  return {calls,attestations,ports:{
    readAttestation:()=>readOrdinaryStorefrontProtectedPreview(env,async args=>{
      attestations.push(args);
      return {data:exists,error:null};
    }),
    makeReader:value=>{
      assert.equal(value,key);
      return new Stripe(value,{maxNetworkRetries:0,httpClient:Stripe.createFetchHttpClient(async (url,init)=>{
        const parsed=new URL(url);
        calls.push({method:init.method,path:parsed.pathname,query:[...parsed.searchParams],headers:new Headers(init.headers)});
        if(parsed.pathname==='/v1/account')return Response.json(readPlatform);
        if(parsed.pathname==='/v2/core/accounts/'+account)return Response.json(readSeller);
        return Response.json({error:{message:'fixture rejected unexpected read'}},{status:404});
      })});
    },
  }};
}

test('restricted SDK transport reads test platform self then only the pinned v2 connected seller',async()=>{
  const fake=harness();
  const result=await verifyOrdinaryLiveSandboxSeller(env,pin,fake.ports);
  assert.deepEqual(result,{state:'sandbox_seller_verified',platformId:platform,sellerId:seller,sellerAccountId:account,livemode:false});
  assert.deepEqual(fake.attestations,[{p_origin:'https://'+env.VERCEL_URL,p_project_id:env.VERCEL_PROJECT_ID,
    p_deployment_id:env.VERCEL_DEPLOYMENT_ID,p_git_sha:env.VERCEL_GIT_COMMIT_SHA}]);
  assert.deepEqual(fake.calls.map(x=>[x.method,x.path]),[['GET','/v1/account'],['GET','/v2/core/accounts/'+account]]);
  assert.deepEqual(fake.calls[1].query.filter(([name])=>name.startsWith('include')).map(([,value])=>value),ordinaryAccountIncludes);
  assert.equal(fake.calls.some(x=>x.headers.has('Stripe-Account')),false);
});

test('wrong branch, live or shared key, mismatched claim and absent or altered attestation never reach the SDK',async()=>{
  for(const changed of [
    {...env,STRIPE_MODE:'live'},{...env,VERCEL_ENV:'production'},{...env,VERCEL_GIT_COMMIT_REF:'main'},
    {...env,SOLDKICKS_ORDINARY_LIVE_SANDBOX_ACCOUNT_KEY:'rk_live_'+('A'.repeat(28))},
    {...env,SOLDKICKS_ORDINARY_LIVE_SANDBOX_ACCOUNT_KEY:'sk_test_'+('A'.repeat(28))},
    {...env,SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:key},{...env,ORDINARY_LIVE_SANDBOX_ACCOUNT_VERIFY:'0'},
  ]) {
    const fake=harness();
    assert.equal((await verifyOrdinaryLiveSandboxSeller(changed,pin,fake.ports)).state,'unavailable');
    assert.equal(fake.attestations.length,0);
    assert.equal(fake.calls.length,0);
  }
  for(const changed of [{...pin,livemode:true},{...pin,platformId:'acct_other'},{...pin,sellerAccountId:'acct_other'},
    {...pin,binding:{...pin.binding,terms_version:'old'}}]){
    const fake=harness();
    assert.equal((await verifyOrdinaryLiveSandboxSeller(env,changed,fake.ports)).state,'binding_mismatch');
    assert.equal(fake.calls.length,0);
  }
  const none=harness({exists:false});
  assert.equal((await verifyOrdinaryLiveSandboxSeller(env,pin,none.ports)).state,'unavailable');
  assert.equal(none.calls.length,0);
  const different=harness();
  const mismatch={...different.ports,readAttestation:async()=>({...await different.ports.readAttestation(),gitSha:'b'.repeat(40)})};
  assert.equal((await verifyOrdinaryLiveSandboxSeller(env,pin,mismatch)).state,'unavailable');
  assert.equal(different.calls.length,0);
});

test('cross-platform and ineligible seller readbacks fail closed',async()=>{
  const wrong=harness({readPlatform:{id:'acct_wrongPlatform',object:'account'}});
  assert.equal((await verifyOrdinaryLiveSandboxSeller(env,pin,wrong.ports)).state,'platform_mismatch');
  assert.deepEqual(wrong.calls.map(x=>x.path),['/v1/account']);
  for(const read of [
    {...providerSeller,id:'acct_differentSeller'},
    {...providerSeller,livemode:true},
    {...providerSeller,metadata:{...providerSeller.metadata,soldkicks_seller_id:'10000000-0000-4000-8000-000000000002'}},
    {...providerSeller,configuration:{merchant:{capabilities:{card_payments:{status:'active'},stripe_balance:{payouts:{status:'pending'}}}}}},
    {...providerSeller,requirements:{entries:[{minimum_deadline:{status:'currently_due'}}]}},
  ]) {
    const fake=harness({readSeller:read});
    assert.equal((await verifyOrdinaryLiveSandboxSeller(env,pin,fake.ports)).state,'seller_not_ready');
  }
});
