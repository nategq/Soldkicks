import assert from 'node:assert/strict';
import {registerHooks,stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {sellerStudioReadinessScope} from '../src/lib/seller-studio-sandbox-readiness.mjs';

const actorId='a0000000-0000-4000-8000-000000000001';
const accountId='acct_fixtureSeller';
const env={
  VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-auction-winner-charge',STRIPE_MODE:'test',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture-anon',
  SOLDKICKS_CONNECT_SANDBOX_SELLER:accountId,SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_test_fixtureDedicated',
  STRIPE_SECRET_KEY:'sk_test_fixtureNormal',
};
const state=globalThis.__soldkicksStudioReadiness={calls:[],bound:true,error:null,log:[]};
const encode=s=>'data:text/javascript,'+encodeURIComponent(s);
const st='const s=globalThis.__soldkicksStudioReadiness;';
const urls={
  '@supabase/ssr':encode(`${st} export const createServerClient=()=>({auth:{getUser:async()=>({data:{user:{id:'${actorId}'}}})}});`),
  '@supabase/supabase-js':encode(`${st} export const createClient=()=>({from(table){
    s.calls.push(['table',table]);
    const api={
      select(){return api;},
      eq(key,value){s.calls.push(['eq',key,value]);return api;},
      is(key,value){s.calls.push(['is',key,value]);return api;},
      update(patch){s.calls.push(['only existing readiness fields',patch]);return api;},
      async single(){return {data:s.profile};},
      async maybeSingle(){return {data:s.bound ? {id:'${actorId}'} : null};},
    };
    return api;
  }});`),
  'next/headers':encode("export const cookies=async()=>({getAll:()=>[]});"),
  '@stream-io/node-sdk':encode("export class StreamClient {}"),
  stripe:encode(`${st} export default class Stripe{
    constructor(key){s.calls.push(['stripe key class',key==='rk_test_fixtureDedicated'?'dedicated':'standard']);
      this.accounts={retrieve:async id=>{s.calls.push(['retrieve',id]);if(s.error)throw s.error;return s.stripeSeller;}};
    }
  }`),
  './marketplace-access-policy':new URL('../src/lib/marketplace-access-policy.ts',import.meta.url).href,
  './seller-country':new URL('../src/lib/seller-country.ts',import.meta.url).href,
  './stripe-environment':new URL('../src/lib/stripe-environment.ts',import.meta.url).href,
};
const hooks=registerHooks({resolve(spec,ctx,next){
  return next(ctx.parentURL?.endsWith('/src/lib/server.ts')&&spec in urls?urls[spec]:spec,ctx);
},load(url,ctx,next){
  if(!url.endsWith('/src/lib/server.ts'))return next(url,ctx);
  return {format:'module',source:stripTypeScriptTypes(readFileSync(new URL(url),'utf8'),{mode:'transform'}),shortCircuit:true};
}});
const {syncSeller}=await import('../src/lib/server.ts');
hooks.deregister();
function setFixture(t,overrides={}){
  state.calls=[];state.log=[];state.error=null;state.bound=true;
  state.profile={id:actorId,stripe_account_id:accountId,stripe_account_country:'US',seller_verified:false};
  state.stripeSeller={id:accountId,metadata:{profile_id:actorId},country:'US',charges_enabled:true,payouts_enabled:true};
  for(const [key,value] of Object.entries({...env,...overrides})){
    const previous=process.env[key];
    if(value===undefined)delete process.env[key];
    else process.env[key]=value;
    t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous;});
  }
}
const observed=()=>state.calls.filter(x=>['stripe key class','retrieve'].includes(x[0]));
test('dedicated account read selects only the exact branch, project, mode, key, and already linked seller',()=>{
  assert.equal(sellerStudioReadinessScope(env,accountId),'sandbox');
  assert.equal(sellerStudioReadinessScope({...env,SOLDKICKS_SINGLE_WINNER_SANDBOX:undefined},accountId),'sandbox');
  assert.equal(sellerStudioReadinessScope({...env,SOLDKICKS_SINGLE_WINNER_SANDBOX:'enabled'},accountId),'sandbox');
  for(const bad of [
    {NEXT_PUBLIC_SUPABASE_URL:'https://different.supabase.co'},{STRIPE_MODE:'live'},
    {SOLDKICKS_CONNECT_SANDBOX_KEY:undefined},{SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_live_fixtureWrong'},
    {LIVE_AUCTION_AUTOPAY_ENABLED:'true'},
  ])assert.equal(sellerStudioReadinessScope({...env,...bad},accountId),'unavailable');
  assert.equal(sellerStudioReadinessScope(env,'acct_foreign'),'unavailable');
  assert.equal(sellerStudioReadinessScope({...env,VERCEL_ENV:'production'},accountId),'standard');
  assert.equal(sellerStudioReadinessScope({...env,VERCEL_GIT_COMMIT_REF:'other-preview'},accountId),'standard');
});
test('actual Studio sync uses dedicated read when generic key is absent; does not update identity or bindings',async t=>{
  setFixture(t,{STRIPE_SECRET_KEY:undefined,LIVE_AUCTION_AUTOPAY_ENABLED:'false'});
  assert.equal((await syncSeller('seller-studio')).seller_verified,true);
  assert.deepEqual(observed(),[['stripe key class','dedicated'],['retrieve',accountId]]);
  assert.deepEqual(state.calls.find(x=>x[0]==='only existing readiness fields'),['only existing readiness fields',{seller_verified:true}]);
  assert.ok(state.calls.some(x=>x[0]==='eq'&&x[1]==='stripe_account_id'&&x[2]===accountId));
});
test('non-Studio and production Studio keep their existing generic client even if a dedicated key exists',async t=>{
  setFixture(t);
  assert.equal((await syncSeller()).seller_verified,true);
  assert.deepEqual(observed(),[['stripe key class','standard'],['retrieve',accountId]]);
  state.calls=[];process.env.VERCEL_ENV='production';
  assert.equal((await syncSeller('seller-studio')).seller_verified,true);
  assert.deepEqual(observed(),[['stripe key class','standard'],['retrieve',accountId]]);
});
test('wrong linked fixture or returned account ID fails closed without generic fallback or persistence',async t=>{
  setFixture(t);
  state.profile.stripe_account_id='acct_foreign';
  assert.equal((await syncSeller('seller-studio')).seller_verified,false);
  assert.deepEqual(observed(),[]);
  state.profile.stripe_account_id=accountId;
  state.stripeSeller.id='acct_other';
  assert.equal((await syncSeller('seller-studio')).seller_verified,false);
  assert.equal(state.calls.some(x=>x[0]==='only existing readiness fields'),false);
  assert.deepEqual(observed(),[['stripe key class','dedicated'],['retrieve',accountId]]);
});
test('dedicated read errors use redacted diagnostics; no eligibility refresh or fallback after denied grant',async t=>{
  setFixture(t);
  state.error=Object.assign(new Error('arbitrary Stripe detail and secret should be redacted'),{statusCode:403});
  t.mock.method(console,'error',(...args)=>state.log.push(args));
  assert.equal((await syncSeller('seller-studio')).seller_verified,false);
  assert.deepEqual(observed(),[['stripe key class','dedicated'],['retrieve',accountId]]);
  assert.deepEqual(state.log,[['Sandbox Seller Studio status sync failed','access_denied']]);
  assert.equal(state.calls.some(x=>x[0]==='only existing readiness fields'),false);
});
