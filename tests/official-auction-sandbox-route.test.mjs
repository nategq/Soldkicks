import assert from 'node:assert/strict';
import {test} from 'node:test';
import {registerHooks} from 'node:module';
const auctionId='11111111-1111-4111-8111-111111111111';
const listingId='22222222-2222-4222-8222-222222222222';
const bidId='33333333-3333-4333-8333-333333333333';
const roomId='44444444-4444-4444-8444-444444444444';
const hostname='soldkicks-official-auction-fixture.vercel.app';
const origin='https://'+hostname;
const response={};
const state={};
class RequestError extends Error{
  constructor(message,status){super(message);this.status=status;}
}
class OfficialSandboxUnverifiedHold extends Error{}
const processor={
  authorize:async scope=>{state.calls.push(['authorize',scope]);if(state.unknown)throw new Error('unknown');
    return {intentId:'pi_Winner',captureBeforeMs:Date.now()+6e6};},
  capture:async(scope,id)=>{state.calls.push(['capture',id,scope.amountCents]);return {intentId:id,amountCents:scope.amountCents};},
  cancel:async(_,id)=>{state.calls.push(['cancel',id]);return {intentId:id};},
  inspect:async()=>{throw new Error('not verified');},
};
function from(table){
  const c={select:()=>c,eq:()=>c,not:()=>c,order:()=>c,limit:()=>c,lte:()=>c,in:()=>c,
    then:resolve=>resolve({data:table==='official_preview_auctions'?[state.lot]:[]}),maybeSingle:async()=>({
    data:table==='official_preview_auctions'?state.lot:table==='official_preview_bids'?state.bid:null,
  })};
  return c;
}
const services={
  OfficialSandboxUnverifiedHold,RequestError,
  account:async()=>{state.calls.push(['account']);return {id:'test-buyer'};},
  viewer:async()=>({email:state.viewer,email_confirmed_at:'1'}),
  requireMarketplaceAccess:async()=>{},
  endpoint:run=>async request=>{try{return Response.json(await run(request));}
    catch(error){return Response.json({error:error.message},{status:error.status??(error.name==='ZodError'?400:503)});}},
  admin:()=>({from,rpc:async(name,args)=>{
    state.calls.push([name,args]);
    return {data:response[name]??{status:'released'}};
  }}),
  officialPreviewStripe:async()=>({}),startOfficialAuctionCardSetup:async()=> 'https://checkout.stripe.com/fixture',
  retrieveOfficialAuctionCard:async()=>({customerId:'cus_Buyer',paymentMethodId:'pm_Buyer'}),
  officialAuctionSandboxStripe:()=>processor,
};
const wire='data:text/javascript,'+encodeURIComponent(`export const {OfficialSandboxUnverifiedHold,RequestError,account,viewer,requireMarketplaceAccess,endpoint,admin,officialPreviewStripe,startOfficialAuctionCardSetup,retrieveOfficialAuctionCard,officialAuctionSandboxStripe}=globalThis[Symbol.for('sk.official.auction.fixture')];`);
globalThis[Symbol.for('sk.official.auction.fixture')]=services;
const hooks=registerHooks({resolve(s,c,n){
  for(const x of ['server','official-auction-sandbox-checkout','official-auction-sandbox-stripe'])
    if(s==='@/lib/'+x)return {shortCircuit:true,url:wire};
  if(s==='@/lib/official-auction-sandbox-environment'||s==='@/lib/official-auction-sandbox-policy')
    return {shortCircuit:true,url:new URL('../src/lib/'+s.split('/').at(-1)+'.ts',import.meta.url).href};
  return n(s,c);
}});
let POST;
try{({POST}=await import('../src/app/api/official-auction-sandbox/route.ts'));}
finally{hooks.deregister();}
function fixture(){
  Object.assign(process.env,{
    VERCEL_ENV:'preview',VERCEL_URL:hostname,OFFICIAL_AUCTION_SANDBOX:'enabled',STRIPE_MODE:'test',
    VERCEL_GIT_COMMIT_REF:'soldkicks-smartscan-autoscan',OFFICIAL_AUCTION_SANDBOX_SCHEMA_VERIFIED:'verified-20261204211000',
    OFFICIAL_AUCTION_SANDBOX_LISTING_IDS:listingId,SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture_only',
    OFFICIAL_AUCTION_SANDBOX_ADMIN_EMAIL:'qa-auction-admin@soldkicks-sandbox.invalid',OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:'uorfkmptxsgwdkezacyc',
    NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
    OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_test_fictionalkey',OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:'acct_1UhOA1LgC2aFSiLC',
  });
  Object.assign(state,{calls:[],viewer:'qa-auction-buyer@soldkicks-sandbox.invalid',unknown:false,
    lot:{id:auctionId,listing_id:listingId,status:'open',room_id:null,mode:'timed',opening_cents:5000,ends_at:new Date(Date.now()+60000).toISOString()},
    bid:{bid_id:bidId,auction_id:auctionId,status:'pending',amount_cents:5000,stripe_customer_id:'cus_Buyer',
      stripe_payment_method_id:'pm_Buyer',created_at:new Date().toISOString(),stripe_intent_id:null}});
  for(const k of Object.keys(response))delete response[k];
}
const post=(payload)=>POST(new Request(origin+'/api/official-auction-sandbox',{
  method:'POST',body:JSON.stringify({auctionId,...payload}),
}));
const bid={action:'bid',bidId,amountCents:5000,setupSessionId:'cs_test_fixture',consent:true};
test('production and shared production database cannot reach the API auth, database or Stripe',async()=>{
  fixture();process.env.VERCEL_ENV='production';
  assert.equal((await post(bid)).status,404);
  fixture();process.env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF='aloahvgxogdhyflipppr';
  process.env.NEXT_PUBLIC_SUPABASE_URL='https://aloahvgxogdhyflipppr.supabase.co';
  assert.equal((await post(bid)).status,404);
  assert.deepEqual(state.calls,[]);
});
test('requires QA users and synthetic listing allowlist, rejecting user-supplied shipping',async()=>{
  fixture();state.viewer='ordinary@example.test';
  assert.equal((await post(bid)).status,403);
  assert.deepEqual(state.calls,[]);
  fixture();state.lot.listing_id=roomId;
  assert.equal((await post(bid)).status,404);
  assert.deepEqual(state.calls,[['account']]);
  fixture();
  assert.equal((await post({...bid,shipping:{name:'Outside details'}})).status,400);
  assert.deepEqual(state.calls,[]);
});
test('begin is durable, accepted after a verified authorization, loser cancellation then DB release',async()=>{
  fixture();
  response.begin_official_preview_bid={status:'pending',bid:state.bid};
  response.accept_official_preview_bid={status:'held',bid:state.bid,release:[{...state.bid,bid_id:roomId,stripe_intent_id:'pi_Loser'}]};
  const r=await post(bid);assert.equal(r.status,200);assert.equal((await r.json()).status,'held');
  assert.deepEqual(state.calls.map(c=>c[0]),['account','begin_official_preview_bid','authorize','accept_official_preview_bid','cancel','release_official_preview_bid']);
  assert.equal(state.calls[1][1].p_shipping.name,'QA Sandbox Buyer');
});
test('an ambiguous processor result keeps the reservation pending with no release or order write',async()=>{
  fixture();state.unknown=true;
  response.begin_official_preview_bid={status:'pending',bid:state.bid};
  const r=await post(bid);assert.equal(r.status,200);assert.equal((await r.json()).status,'pending');
  assert.deepEqual(state.calls.map(c=>c[0]),['account','begin_official_preview_bid','authorize']);
});
test('admin settles only the committed winner and finalizes after verified capture',async()=>{
  fixture();
  assert.equal((await post({action:'settle'})).status,403);
  assert.deepEqual(state.calls,[['account']]);
  state.calls=[];state.viewer='qa-auction-admin@soldkicks-sandbox.invalid';
  response.close_official_preview_auction={status:'capture_pending',winner:{...state.bid,stripe_intent_id:'pi_Winner'},release:[]};
  response.finalize_official_preview_auction={status:'captured',order_id:'fixture-order'};
  const r=await post({action:'settle'});assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{status:'captured',orderId:'fixture-order',releasePending:0});
  assert.deepEqual(state.calls.map(c=>c[0]),['account','close_official_preview_auction','capture','finalize_official_preview_auction']);
});

test('the isolated scheduler requires its own secret and runs the same close worker without a user session',async()=>{
  fixture();
  const workerSecret='sandbox-fixture-worker-secret-123456789';
  process.env.OFFICIAL_AUCTION_SANDBOX_WORKER_KEY=workerSecret;
  const worker=(secret)=>POST(new Request(origin+'/api/official-auction-sandbox?worker=1',{
    method:'POST',headers:{Authorization:'Bearer '+secret},
  }));
  assert.equal((await worker('wrong')).status,403);
  assert.deepEqual(state.calls,[]);
  response.close_official_preview_auction={status:'open',release:[]};
  const r=await worker(workerSecret);
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{checked:1,deferred:0});
  assert.deepEqual(state.calls.map(x=>x[0]),['close_official_preview_auction']);
  state.calls=[];state.lot.listing_id=roomId;
  const excluded=await worker(workerSecret);
  assert.deepEqual(await excluded.json(),{checked:0,deferred:0});
  assert.deepEqual(state.calls,[]);
});

test('a previously canceled winner restores stock only after remaining hold releases finish',async()=>{
  fixture();state.viewer='qa-auction-admin@soldkicks-sandbox.invalid';
  response.close_official_preview_auction={status:'capture_pending',winner:null,
    release:[{...state.bid,stripe_intent_id:'pi_Loser'}]};
  response.expire_official_preview_auction={status:'expired'};
  const r=await post({action:'settle'});
  assert.deepEqual(await r.json(),{status:'expired',releasePending:0});
  assert.deepEqual(state.calls.map(c=>c[0]),['account','close_official_preview_auction','cancel',
    'release_official_preview_bid','expire_official_preview_auction']);
});
