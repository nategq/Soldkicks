import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDirectAuctionBrowserEntry} from '../src/lib/soldkicks-direct-auction-browser-entry.mjs';

const [roomId,roundId,bidId,actorId]=[1,2,3,4].map(n=>`${n}0000000-0000-4000-8000-000000000000`);
const origin='https://auction.soldkicks.invalid';
const url=origin+'/api/live/direct-auction';
const req=(body,headers={})=>new Request(url,{method:'POST',
  headers:{origin,'content-type':'application/json',...headers},body:JSON.stringify(body)});
function fixture(overrides={}){
  const calls=[];
  const ports={mode:'isolated-fixture',origin,viewer:async()=>({id:actorId,emailVerified:true}),
    authorize:async a=>{calls.push(['authorize',a]);return true;},
    view:async()=>({roomId,roundId,state:'preparing',serverNow:'2026-12-08T00:00:00Z',canBid:true,readyToBid:false,
      actorId,providerSecret:'private'}),
    host:async(action,b,a)=>{calls.push(['host',action,b,a]);return {state:'awaiting_buyers',roomId,roundId,readyCount:1,providerSecret:'private'};},
    shipping:async b=>{calls.push(['shipping',b]);return true;},
    bid:async b=>{calls.push(['bid',b]);return {state:'accepted',providerSecret:'private'};},
    buyerSetup:{start:async b=>{calls.push(['setup',b]);return {state:'setup',url:'https://checkout.stripe.com/c/pay/test'};},
      verify:async b=>{calls.push(['verify',b]);return {state:'ready',providerSecret:'private'};}},...overrides};
  return {entry:buildDirectAuctionBrowserEntry(ports),calls};
}
test('default and non-fixture release return 404 without reading session or provider',async()=>{
  const off=buildDirectAuctionBrowserEntry(undefined);
  assert.equal((await off(req({action:'start',roomId,roundId}))).status,404);
  const {entry,calls}=fixture({mode:'live',viewer:async()=>{throw Error('must not load');}});
  assert.equal((await entry(req({action:'start',roomId,roundId}))).status,404);
  assert.deepEqual(calls,[]);
});
test('viewer projection is private and has only room/round/state/clock/readiness fields',async()=>{
  const {entry}=fixture();
  const r=await entry(new Request(url+'?roomId='+roomId));
  assert.equal(r.headers.get('cache-control'),'private, no-store');
  const b=await r.json();
  assert.equal(b.roomId,roomId);
  assert.equal(b.readyToBid,false);
  assert.equal(b.providerSecret,undefined);
  assert.equal(b.actorId,undefined);
});
test('host and buyer use authenticated actor and exact scope; no identity supplied by browser',async()=>{
  const {entry,calls}=fixture();
  const b=await (await entry(req({action:'start',roomId,roundId}))).json();
  assert.deepEqual(b,{state:'awaiting_buyers',roundId,readyCount:1});
  assert.deepEqual(calls[1],['host','start',{roomId,roundId},actorId]);
  await entry(req({action:'bid',roomId,roundId,bidId,amountCents:1300}));
  assert.deepEqual(calls[3],['bid',{roomId,roundId,bidId,amountCents:1300,buyerId:actorId}]);
  const r=await entry(req({action:'verify',roomId,roundId}));
  assert.deepEqual(await r.json(),{state:'ready'});
});
test('setup requires explicit current consent and returns only hosted Stripe Checkout URL',async()=>{
  const b={action:'setup',roomId,roundId,consentVersion:'soldkicks-direct-auction-card-v1'};
  const {entry,calls}=fixture();
  assert.equal((await entry(req({...b,consentVersion:'old'}))).status,400);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await (await entry(req(b))).json(),{state:'setup',url:'https://checkout.stripe.com/c/pay/test'});
});
test('different origin, unverified and unauthorized sessions never invoke mutations',async()=>{
  const b={action:'cancel',roomId,roundId};
  const cross=fixture();
  assert.equal((await cross.entry(req(b,{'sec-fetch-site':'cross-site'}))).status,403);
  assert.deepEqual(cross.calls,[]);
  const unverified=fixture({viewer:async()=>({id:actorId,emailVerified:false})});
  assert.equal((await unverified.entry(req(b))).status,401);
  assert.deepEqual(unverified.calls,[]);
  const denied=fixture({authorize:async()=>false});
  assert.equal((await denied.entry(req(b))).status,404);
  assert.deepEqual(denied.calls,[]);
});

test('shipping accepts only the exact address and never echoes it',async()=>{
  const {entry,calls}=fixture();
  const address={name:'Synthetic Buyer',address:{line1:'100 Test Avenue',city:'New York',state:'NY',postal_code:'10001',country:'US'}};
  const b={action:'shipping',roomId,roundId,address};
  assert.equal((await entry(req({...b,address:{...address,account:'acct_wrong'}}))).status,400);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await (await entry(req(b))).json(),{state:'saved'});
  assert.deepEqual(calls[1],['shipping',{roomId,roundId,address,buyerId:actorId}]);
});

test('actual app entry GET/POST remain dormant regardless of browser inputs',async()=>{
  const {GET,POST}=await import('../src/app/api/live/direct-auction/route.ts');
  assert.equal((await GET(new Request(url+'?roomId='+roomId))).status,404);
  assert.equal((await POST(req({action:'start',roomId,roundId}))).status,404);
});
