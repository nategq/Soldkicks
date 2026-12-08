import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAuctionPreviewBrowser} from '../src/lib/soldkicks-direct-auction-preview-browser.mjs';

const [hostId,buyerId,other,roomId,roundId,bidId]=[1,2,3,4,5,6].map(n=>`${n}0000000-0000-4000-8000-000000000000`);
const origin='https://soldkicks-rehearsal-preview.vercel.app';
const sellerAccountId='acct_syntheticSeller',platformAccountId='acct_syntheticPlatform';
const endpoint=origin+'/api/live/direct-auction';
const request=b=>new Request(endpoint,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(b)});
const scope={mode:'hosted-sandbox',origin,hostId,buyerIds:[buyerId,other],sellerAccountId,platformAccountId};
function fixture(input={}){
  const calls=[];
  const opts={scope,proveDatabaseScope:async()=>({state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'}),
    viewVerifiedSession:async()=>({id:buyerId,emailVerified:true}),
    adapters:{mode:'hosted-sandbox',sellerAccountId,checkRoomAccess:async a=>{calls.push(['access',a]);return true;},
      bid:async b=>{calls.push(['bid',b]);return {state:'accepted'};},host:async b=>{calls.push(['host',b]);return {state:'live',roomId};},
      setup:async b=>{calls.push(['setup',b]);return {state:'setup',url:'https://checkout.stripe.com/c/pay/test'};},verify:async()=>({state:'ready'})},
    serviceRpc:async(name,args)=>{
      calls.push([name,args]);
      if(name==='soldkicks_auction_preview_read_actor_view')
        return {roomId,roundId,state:'preparing',serverNow:'2026-12-08T12:00:00Z',canBid:true,readyToBid:false,
          cardReady:true,shippingReady:false,customerId:'private'};
      return name==='soldkicks_auction_preview_save_actor_shipping';
    },...input};
  return {calls,entry:buildAuctionPreviewBrowser(opts)};
}
async function env(_t,fn,mode='preview'){
  const values={VERCEL_ENV:mode,VERCEL_URL:new URL(origin).host,VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement'};
  const prev=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));
  Object.assign(process.env,values);
  try{await fn();}finally{for(const [k,v] of Object.entries(prev)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
}
test('hosted rehearsal is not reachable from production, even with complete Preview ports',async t=>env(t,async()=>{
  const f=fixture();assert.equal((await f.entry(request({action:'setup',roomId,roundId,consentVersion:'soldkicks-direct-auction-card-v1'}))).status,404);
  assert.deepEqual(f.calls,[]);
},'production'));
test('uses authenticated actor only and segregates role, round and readiness',async t=>env(t,async()=>{
  const f=fixture();
  const view=await (await f.entry(new Request(endpoint+'?roomId='+roomId))).json();
  assert.equal(view.shippingReady,false);
  assert.equal(view.customerId,undefined);
  assert.equal((await f.entry(request({action:'start',roomId,roundId}))).status,404);
  assert.equal((await f.entry(request({action:'bid',roomId,roundId,bidId,amountCents:1000}))).status,404);
  assert.equal((await f.entry(request({action:'verify',roomId,roundId:other}))).status,404);
  assert.deepEqual(f.calls.find(([n])=>n==='soldkicks_auction_preview_read_actor_view')?.[1],{
    p_room:roomId,p_actor:buyerId,p_host:hostId,p_account:sellerAccountId,
  });
  assert.equal(f.calls.some(([n])=>['host','bid'].includes(n)),false);
}));
test('missing test database attestation fails closed before adapter or SQL actions',async t=>env(t,async()=>{
  const f=fixture({proveDatabaseScope:async()=>null});
  assert.equal((await f.entry(request({action:'verify',roomId,roundId}))).status,404);
  assert.deepEqual(f.calls,[]);
}));
test('exact hosted scope delegates setup, and uploads buyer shipping without returning it',async t=>env(t,async()=>{
  const f=fixture();
  const r=await f.entry(request({action:'setup',roomId,roundId,consentVersion:'soldkicks-direct-auction-card-v1'}));
  assert.equal((await r.json()).state,'setup');
  const [,args]=f.calls.find(([name])=>name==='setup');
  assert.equal(args.actorId,buyerId);assert.equal(args.sellerAccountId,sellerAccountId);
  const address={name:'Synthetic Buyer',address:{line1:'100 Test Avenue',city:'New York',state:'NY',postal_code:'10001',country:'US'}};
  assert.deepEqual(await (await f.entry(request({action:'shipping',roomId,roundId,address}))).json(),{state:'saved'});
  assert.deepEqual(f.calls.find(([name])=>name==='soldkicks_auction_preview_save_actor_shipping')?.[1],{
    p_room:roomId,p_round:roundId,p_actor:buyerId,p_host:hostId,p_account:sellerAccountId,p_address:address,
  });
}));
