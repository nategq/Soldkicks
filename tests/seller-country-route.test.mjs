import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

// Exercise the actual route with deterministic Stripe and database doubles.
// No credentials, network requests, or seller records outside this test.
const state={
  mode:'test',profile:{},accounts:[],creates:[],links:[],updates:[],idempotency:[],
};
class RequestError extends Error {
  constructor(message,status){super(message);this.status=status;}
}
const fixtures={
  RequestError,
  account:async()=>state.profile,
  viewer:async()=>({id:'viewer'}),
  syncSeller:async()=>state.profile,
  requireMarketplaceAccess:async()=>{},
  origin:()=>'https://soldkicks.test',
  endpoint:run=>async request=>{
    try{return Response.json(await run(request));}
    catch(error){return Response.json({error:error.message},{status:error.status??500});}
  },
  admin:()=>({from:()=>({
    update:values=>{
      const conditions=[];
      const query={
        eq:(field,value)=>{conditions.push([field,value]);return query;},
        is:(field,value)=>{conditions.push([field,value]);return query;},
        select:()=>query,
        maybeSingle:async()=>{
          const matches=conditions.every(([field,value])=>state.profile[field]===value);
          if(!matches)return {data:null,error:null};
          state.updates.push(values);
          Object.assign(state.profile,values);
          return {data:{id:state.profile.id},error:null};
        },
      };
      return query;
    },
  })}),
  stripe:()=>({
    accounts:{
      retrieve:async id=>state.accounts.find(account=>account.id===id),
      create:async (input,options)=>{
        state.creates.push(input);
        state.idempotency.push(options.idempotencyKey);
        const account={id:'acct_Created',country:state.returnCountry??input.country,metadata:input.metadata};
        state.accounts.push(account);
        return account;
      },
    },
    accountLinks:{create:async input=>{
      state.links.push(input.account);
      return {url:'https://connect.stripe.test/onboarding'};
    }},
  }),
};
const fixtureSymbol=Symbol.for('soldkicks.country.test.mocks');
globalThis[fixtureSymbol]=fixtures;
const wire='data:text/javascript,'+encodeURIComponent(`
  const f=globalThis[Symbol.for('soldkicks.country.test.mocks')];
  export const {RequestError,account,viewer,syncSeller,requireMarketplaceAccess,origin,endpoint,admin,stripe}=f;
`);
const live='data:text/javascript,'+encodeURIComponent(`
  export const liveBidShipping=globalThis[Symbol.for('soldkicks.country.test.schema')];
  export const startLiveCardSetup=()=>{throw Error('wrong route')};
`);
const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==='@/lib/server')return {shortCircuit:true,url:wire};
  if(specifier==='@/lib/live-auction-payment')return {shortCircuit:true,url:live};
  if(specifier==='@/lib/soldkicks-sandbox-seller-onboarding')
    return {shortCircuit:true,url:new URL('../src/lib/soldkicks-sandbox-seller-onboarding.ts',import.meta.url).href};
  if(specifier==='@/lib/seller-country')
    return {shortCircuit:true,url:new URL('../src/lib/seller-country.ts',import.meta.url).href};
  return next(specifier,context);
}});
let POST;
try{
  // zod evaluates every branch of this route's input schema.
  globalThis[Symbol.for('soldkicks.country.test.schema')]=(await import('zod')).z.object({});
  ({POST}=await import('../src/app/api/stripe/onboard/route.ts'));
}finally{hooks.deregister();}

function fixture(mode,overrides={}){
  Object.assign(state,{profile:{
    id:'profile',stripe_account_id:null,stripe_account_country:null,stripe_preview_account_id:null,stripe_preview_country:null,seller_verified:false,...overrides,
  },accounts:[],creates:[],links:[],updates:[],idempotency:[],returnCountry:null});
  process.env.STRIPE_MODE=mode;
  delete process.env.VERCEL_ENV;
}
const post=country=>POST(new Request('https://soldkicks.test/api/stripe/onboard',{
  method:'POST',body:JSON.stringify({action:'seller',...(country?{country}:{})}),
}));

test('foreign country goes only to sandbox Preview, not the canonical seller link',async()=>{
  fixture('test');
  assert.equal((await post('CA')).status,200);
  assert.deepEqual(state.updates,[{stripe_preview_account_id:'acct_Created',stripe_preview_country:'CA'}]);
  assert.equal(state.profile.stripe_account_id,null);
  assert.equal(state.profile.seller_verified,false);
  assert.equal(state.creates[0].controller.stripe_dashboard.type,'express');
  assert.equal((await post('GB')).status,409);
  assert.equal((await post()).status,200);
  assert.equal(state.creates.length,1);
  assert.deepEqual(state.links,['acct_Created','acct_Created']);
});

test('unsupported, live-foreign and linked-country changes do no Stripe writes',async()=>{
  fixture('test');
  assert.equal((await post('CN')).status,409);
  fixture('live');
  assert.equal((await post('CA')).status,409);
  fixture('test',{stripe_account_id:'acct_Old',stripe_account_country:'US',seller_verified:true});
  assert.equal((await post('CA')).status,409);
  assert.deepEqual([state.creates,state.links,state.updates],[[],[],[]]);
});

test('verified US Sandbox account reuses its Stripe link, without replacement',async()=>{
  fixture('test',{stripe_account_id:'acct_Old',seller_verified:true});
  state.accounts.push({id:'acct_Old',country:'US',metadata:{profile_id:'profile'}});
  assert.equal((await post()).status,200);
  assert.deepEqual([state.creates,state.updates,state.links],[[],[],['acct_Old']]);
});

test('a mismatched country reported by Stripe never binds to the profile or opens an onboarding link',async()=>{
  fixture('test');
  state.returnCountry='US';
  assert.equal((await post('CA')).status,409);
  assert.deepEqual([state.updates,state.links],[[],[]]);
});

test('the public production seller route cannot create, resume, or reopen a Stripe account',async()=>{
  for(const mode of ['test','live']){
    fixture(mode,{stripe_account_id:'acct_Old',seller_verified:true});
    process.env.VERCEL_ENV='production';
    const result=await post('US');
    assert.equal(result.status,409);
    assert.match((await result.json()).error,/not enabled on SoldKicks yet/i);
    assert.deepEqual([state.creates,state.updates,state.links],[[],[],[]]);
    const payouts=await POST(new Request('https://soldkicks.test/api/stripe/onboard',{
      method:'POST',body:JSON.stringify({action:'payouts'}),
    }));
    assert.equal(payouts.status,409);
  }
});

test('the storefront-only production build does not set up Sandbox profile cards',async()=>{
  fixture('test');
  Object.assign(process.env,{VERCEL_ENV:'production',SOLDKICKS_STOREFRONT_ROLLOUT:'enabled',
    NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'});
  for(const body of [
    {action:'card'},
    {action:'storefront_card',listingId:'11111111-1111-4111-8111-111111111111'},
  ]){
    const result=await POST(new Request('https://soldkicks.test/api/stripe/onboard',{
      method:'POST',body:JSON.stringify(body),
    }));
    assert.equal(result.status,409);
    assert.match((await result.json()).error,/Official Drops use live Checkout/);
  }
  assert.deepEqual([state.creates,state.updates,state.links],[[],[],[]]);
});
