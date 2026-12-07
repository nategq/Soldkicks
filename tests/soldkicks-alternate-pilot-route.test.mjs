import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import * as pilot from '../src/lib/soldkicks-live-seller-onboarding-pilot.mjs';

const realRequire=createRequire(import.meta.url);
const src=readFileSync(new URL('../src/app/api/stripe/direct-seller-pilot/route.ts',import.meta.url),'utf8');
const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
const primary='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const alternate='53489faf-7aa9-4033-bb67-f99965cc85a9';
const owner='98e72fe2-2f11-4a7c-8ae4-8a4737701825';
const platform='acct_1UhWcfL3kS8Xmdg8';
const endpointUrl='https://soldkicks.com/api/stripe/direct-seller-pilot';
const consent=pilot.liveSellerPilotConsentVersion;
const baseEnv={
  VERCEL_ENV:'production',STRIPE_MODE:'test',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:owner,
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT:'enabled',
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY:['rk','live','OnlySyntheticFixtureNeverNetwork'].join('_'),
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE:primary,
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_PROFILE:alternate,
};

class RequestError extends Error {
  constructor(message,status){super(message);this.status=status;}
}

function fixture({id=alternate,approve,linked,ownerOfOfficial=false,unverified=false,mismatch=false}={}){
  const env={...baseEnv,SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_CREATE_PROFILE:approve};
  const observed=[];
  let stored=linked?{stripe_account_id:linked,consent_version:consent,consent_at:new Date().toISOString()}:null;
  const connected=(stripeId,profileId)=>({id:stripeId,country:'US',
    metadata:{profile_id:profileId,soldkicks_direct_scope:'soldkicks_live_direct_pilot_v1'},
    controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}},
    requirements:{currently_due:['external_account']},
  });
  class MockStripe {
    constructor(key){assert.equal(key,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY);observed.push(['stripe-instance']);}
    accounts={
      retrieve:async stripeId=>{
        observed.push(['stripe-retrieve',stripeId]);
        return stripeId===null?{id:platform,charges_enabled:true,payouts_enabled:true}:connected(stripeId,mismatch?primary:id);
      },
      create:async (params,options)=>{
        observed.push(['stripe-create',params,options]);
        return connected('acct_NewOnlyFixture',id);
      },
    };
    accountLinks={
      create:async params=>{
        observed.push(['stripe-link',params]);
        return {url:'https://connect.stripe.com/setup/e/fixture'};
      },
    };
  }
  const db={from:table=>{
    observed.push(['db-table',table]);
    let binding;
    const fetch=async ()=>{
      if(table==='marketplace_profiles')return {data:{id,stripe_account_id:null}};
      if(table==='sneaker_listings')return {data:ownerOfOfficial?{id:'owned'}:null};
      if(binding){stored={...stored,...binding};observed.push(['db-bind',binding]);}
      return {data:stored};
    };
    const q={
      select:()=>q,eq:(field,value)=>{if(['profile_id','seller_id','id'].includes(field))assert.equal(value,id);return q;},
      is:()=>q,limit:()=>q,single:fetch,maybeSingle:fetch,
      upsert:async data=>{observed.push(['db-reserve',data]);stored??={...data,stripe_account_id:null,consent_at:new Date().toISOString()};return {};},
      update:data=>{binding=data;return q;},
    };
    return q;
  }};
  const fakeServer={
    admin:()=>db,viewer:async()=>({id,email_confirmed_at:unverified?null:new Date().toISOString()}),
    requireMarketplaceAccess:async actor=>assert.equal(actor,id),
    RequestError,validRequestOrigin:req=>req.headers.get('origin')==='https://soldkicks.com',
    endpoint:fn=>async req=>{
      try{return Response.json(await fn(req));}
      catch(err){return Response.json({error:err.message},{status:err.status??500});}
    },
  };
  const mockedModule={exports:{}};
  const inject=name=>{
    if(name==='stripe')return MockStripe;
    if(name==='@/lib/server')return fakeServer;
    if(name==='@/lib/soldkicks-live-seller-onboarding-pilot.mjs')return pilot;
    if(name==='zod')return realRequire(name);
    assert.fail('Unexpected dependency in route fixture: '+name);
  };
  // Transpile the actual source without replacing its routing logic. Mock only
  // session verification, the database adapter, and Stripe network operations.
  new Function('require','module','exports','process',js)(inject,mockedModule,mockedModule.exports,{env});
  const request=(method,origin='https://soldkicks.com')=>new Request(endpointUrl,{
    method,headers:{origin,'content-type':'application/json'},
    ...(method==='POST'?{body:JSON.stringify({country:'US',consent})}:{}),
  });
  return {observed,GET:()=>mockedModule.exports.GET(request('GET')),POST:origin=>mockedModule.exports.POST(request('POST',origin))};
}

test('unapproved alternate reads approval state, with no database or provider writes',async()=>{
  for(const approve of [undefined,'owner-approved',primary]){
    const f=fixture({approve});
    const status=await f.GET();
    assert.equal(status.headers.get('Cache-Control'),'private, no-store');
    assert.deepEqual(await status.json(),{state:'approval_required'});
    assert.deepEqual(await (await f.POST()).json(),{state:'approval_required'});
    assert.ok(!f.observed.some(([name])=>name.startsWith('stripe')||['db-reserve','db-bind'].includes(name)));
  }
});

test('alternate creation requires exact verified UUID and consent; no other account is touched',async()=>{
  for(const opts of [{id:owner},{id:'a12a7def-975d-41b1-a240-ff09ee0c0bcd'},{unverified:true},{ownerOfOfficial:true}]){
    const f=fixture({...opts,approve:alternate});
    assert.equal((await f.POST()).status,404);
    assert.ok(!f.observed.some(([name])=>name.startsWith('stripe')||name==='db-reserve'));
  }
  const f=fixture({approve:alternate});
  assert.equal((await f.POST('https://outside.example')).status,403);
  assert.ok(!f.observed.some(([name])=>name.startsWith('stripe')||name==='db-reserve'));
  const result=await f.POST();
  assert.deepEqual(await result.json(),{state:'requirements_pending',url:'https://connect.stripe.com/setup/e/fixture'});
  assert.equal((await f.POST()).status,200);
  assert.deepEqual(f.observed.filter(([name])=>name==='stripe-create').map(([,params,options])=>[params.metadata.profile_id,options.idempotencyKey]),[[alternate,'soldkicks-live-direct-pilot-v1-'+alternate]]);
});

test('bound account resumes only under matching server-verified seller metadata, including primary recovery',async()=>{
  for(const id of [primary,alternate]){
    const f=fixture({id,linked:'acct_BoundOnlyFixture'});
    assert.deepEqual(await (await f.GET()).json(),{state:'requirements_pending',tasks:['bank'],reviewing:false});
    assert.equal((await f.POST()).status,200);
    const calls=f.observed.filter(([name])=>name==='stripe-link');
    assert.equal(calls.length,1);
    assert.equal(calls[0][1].account,'acct_BoundOnlyFixture');
    assert.ok(!f.observed.some(([name])=>name==='stripe-create'||name==='db-bind'));
  }
  const cross=fixture({linked:'acct_BoundOnlyFixture',mismatch:true});
  assert.equal((await cross.GET()).status,404);
  assert.equal((await cross.POST()).status,404);
  assert.ok(!cross.observed.some(([name])=>name==='stripe-link'||name==='stripe-create'||name==='db-reserve'));
});
