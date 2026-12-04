import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const source=x=>'data:text/javascript,'+encodeURIComponent(x);
const seller='aa000000-1111-4111-8111-000000000001';
const item='bb000000-1111-4111-8111-000000000001';
const ended='2026-12-04T17:40:30.123Z';
const state=globalThis.__bidSettings={
  owner:{id:seller,seller_verified:true},calls:[],tasks:[],settled:[],error:null,sandbox:true,
  response:{ends_at:ended,already_closed:false,had_bids:true,settlement_ready:true},
};
const refs={
  'next/server':source('export const after=fn=>globalThis.__bidSettings.tasks.push(fn);'),
  '@/lib/server':source(`
    const state=globalThis.__bidSettings;
    export class RequestError extends Error{constructor(text,status){super(text);this.status=status}}
    export const account=async()=>state.owner;
    export const admin=()=>({rpc(name,args){state.calls.push([name,args]); const result={data:state.response,error:state.error};return {...result,single:()=>result};}});
    export const endpoint=fn=>async request=>{try{return Response.json(await fn(request));}catch(error){return Response.json({error:error.message},{status:error.status??400});}};
  `),
  '@/lib/storefront-settlement':source(`
    const state=globalThis.__bidSettings;
    export const storefrontSettlementEnabled=()=>state.sandbox;
    export const runStorefrontSettlement=async id=>state.settled.push(id);
  `),
};
const hooks=registerHooks({resolve(spec,ctx,next){
  return next(ctx.parentURL?.endsWith('/api/listings/bid-settings/route.ts')&&spec in refs?refs[spec]:spec,ctx);
}});
const {POST}=await import('../src/app/api/listings/bid-settings/route.ts');
hooks.deregister();
const post=body=>POST(new Request('https://soldkicks.test/api/listings/bid-settings',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
}));

test('one close locks the seller/listing and queues only the existing Sandbox flow',async()=>{
  let res=await post({action:'end_now',listingId:item});
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{endsAt:ended,hadBids:true,alreadyClosed:false,settlement:'sandbox_queued'});
  assert.deepEqual(state.calls.pop(),['end_storefront_bid_now',{p_seller:seller,p_listing:item}]);
  assert.deepEqual(state.settled,[]);
  await state.tasks.pop()();
  assert.deepEqual(state.settled,[item]);

  state.response={...state.response,already_closed:true};
  res=await post({action:'end_now',listingId:item});
  assert.equal((await res.json()).alreadyClosed,true);
  assert.equal(state.tasks.length,0);
});

test('no-bid or legacy Preview rows cannot trigger a Sandbox payment',async()=>{
  state.response={ends_at:ended,already_closed:false,had_bids:false,settlement_ready:false};
  let reply=await post({action:'end_now',listingId:item});
  assert.equal((await reply.json()).settlement,'no_bids');
  state.response={...state.response,had_bids:true,settlement_ready:true};
  state.sandbox=false;
  reply=await post({action:'end_now',listingId:item});
  assert.equal((await reply.json()).settlement,'preview_only');
  assert.equal(state.tasks.length,0);
});

test('message setting applies only through the seller RPC and false is valid',async()=>{
  state.response=false;
  const reply=await post({action:'messages',listingId:item,enabled:false});
  assert.equal(reply.status,200);
  assert.deepEqual(await reply.json(),{enabled:false});
  assert.deepEqual(state.calls.pop(),['set_storefront_bid_messages',{p_seller:seller,p_listing:item,p_enabled:false}]);
});

test('nonverified seller, injected payment inputs and database rejections fail closed',async()=>{
  const size=state.calls.length;
  state.owner.seller_verified=false;
  assert.equal((await post({action:'end_now',listingId:item})).status,403);
  state.owner.seller_verified=true;
  assert.equal((await post({action:'end_now',listingId:item,chargeWinnerNow:true})).status,400);
  assert.equal(state.calls.length,size);
  state.error={code:'P0001',message:'A scheduled storefront bid cannot end before it starts'};
  assert.equal((await post({action:'end_now',listingId:item})).status,409);
  assert.equal(state.tasks.length,0);
});
