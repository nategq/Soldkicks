import test from 'node:test';
import assert from 'node:assert/strict';
import {createDirectAuctionEntry} from '../src/lib/soldkicks-live-direct-auction-entry.mjs';

const origin='https://fixture.soldkicks.invalid';
const roomId='10000000-0000-0000-0000-000000000001';
const roundId='10000000-0000-0000-0000-000000000002';
const bidId='10000000-0000-0000-0000-000000000003';
const buyerId='10000000-0000-0000-0000-000000000004';
const bid={roomId,roundId,bidId,amountCents:1100};
const make=(kind,payload,headers={},url=origin)=>new Request(url+'/api/isolated/'+kind,{
  method:'POST',headers:{'Content-Type':'application/json',...(kind==='bid'?{Origin:origin}:{}),...headers},
  body:JSON.stringify(payload),
});
function create(overrides={}){
  const calls=[];
  const bindings={
    mode:'isolated-fixture',origin,
    async viewVerifiedSession(){calls.push('viewer');return {id:buyerId,emailVerified:true};},
    async checkBidTradeAccess(p){calls.push(['access',p]);return true;},
    async authorizeSchedulerRequest(_request,p){calls.push(['scheduler',p]);return true;},
    async serviceRpc(name,params){
      calls.push([name,params]);
      if(name==='soldkicks_auction_read_bid_retry')return {bidId,amountCents:1100};
      if(name==='soldkicks_auction_read_exact_room_round')return {roomId,roundId,state:'open',
        openedAt:'2026-12-07T01:00:00Z',closesAt:'2026-12-07T01:30:00Z',serverNow:'2026-12-07T01:30:00Z'};
      if(name==='soldkicks_auction_acquire_mapped_round')return {outcome:'no_bid'};
      assert.fail('unexpected RPC: '+name);
    },
    loadBuyerConsent(){assert.fail('must not load card twice for an accepted bid');},
    settlementStore:{openProviderAttempt(){assert.fail('unexpected winner attempt');},bindIntent(){assert.fail('unexpected bind');}},
    provider:{
      createIntent(){assert.fail('unexpected create');},
      retrieveIntent(){assert.fail('unexpected fetch');},
      confirmIntent(){assert.fail('unexpected confirm');},
    },
    ...overrides,
  };
  return {calls,bindings,entry:createDirectAuctionEntry(bindings)};
}

test('unbound, incomplete and hosted adapters stay dormant despite environment/global checkout flags',async()=>{
  const {bindings,calls}=create();
  assert.equal((await createDirectAuctionEntry().bid(make('bid',bid))).status,404);
  assert.equal((await createDirectAuctionEntry({...bindings,provider:null}).bid(make('bid',bid))).status,404);
  assert.equal((await createDirectAuctionEntry({...bindings,origin:'https://soldkicks.com'}).bid(make('bid',bid))).status,404);
  assert.equal((await createDirectAuctionEntry({...bindings,origin:'https://other-team-preview.vercel.app'}).bid(make('bid',bid))).status,404);
  const original=process.env.VERCEL_ENV;
  const flag=process.env.LIVE_AUCTION_AUTOPAY_ENABLED;
  try{
    process.env.VERCEL_ENV='production';process.env.LIVE_AUCTION_AUTOPAY_ENABLED='true';
    assert.equal((await createDirectAuctionEntry(bindings).tick(make('tick',{roomId,roundId}))).status,404);
    process.env.VERCEL_ENV='preview';
    assert.equal((await createDirectAuctionEntry(bindings).bid(make('bid',bid))).status,404);
  }finally{
    if(original===undefined)delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV=original;
    if(flag===undefined)delete process.env.LIVE_AUCTION_AUTOPAY_ENABLED;
    else process.env.LIVE_AUCTION_AUTOPAY_ENABLED=flag;
  }
  assert.deepEqual(calls,[]);
});
test('the bid route takes verified user from server session and scopes a retry to that user and exact room/round',async()=>{
  const {entry,calls}=create();
  const response=await entry.bid(make('bid',bid));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{state:'accepted'});
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(calls,['viewer',['access',{buyerId,roomId,roundId}],
    ['soldkicks_auction_read_bid_retry',{p_buyer:buyerId,p_bid:bidId,p_room:roomId,p_round:roundId}]]);
});
test('cross-origin, payment identities, listing overrides and oversized body never reach session or RPC',async()=>{
  const {entry,calls}=create();
  assert.equal((await entry.bid(make('bid',bid,{Origin:'https://example.com'}))).status,403);
  assert.equal((await entry.bid(make('bid',bid,{'Sec-Fetch-Site':'cross-site'}))).status,403);
  assert.equal((await entry.bid(make('bid',{}, {},'https://example.com'))).status,403);
  for(const field of ['buyerId','card','customerId','sellerAccount','listingId','intentId','liveMode']){
    assert.equal((await entry.bid(make('bid',{...bid,[field]:'client-override'}))).status,400);
  }
  assert.equal((await entry.bid(make('bid',{...bid,bidId:'a'.repeat(3000)}))).status,400);
  assert.deepEqual(calls,[]);
});
test('unverified or restricted account cannot trade or fall through to another path',async()=>{
  const u=create({viewVerifiedSession:async()=>({id:buyerId,emailVerified:false})});
  assert.equal((await u.entry.bid(make('bid',bid))).status,401);
  assert.deepEqual(u.calls,[]);
  const n=create({checkBidTradeAccess:async()=>false});
  assert.equal((await n.entry.bid(make('bid',bid))).status,404);
  assert.deepEqual(n.calls,['viewer']);
});
test('browser cannot tick; exact scheduler payload passes only its mapped round to the worker',async()=>{
  const {entry,calls}=create();
  assert.equal((await entry.tick(make('tick',{roomId,roundId},{Origin:origin}))).status,403);
  assert.equal((await entry.tick(make('tick',{roomId,roundId},{Cookie:'placeholder=true'}))).status,403);
  assert.equal((await entry.tick(make('tick',{roomId,roundId,listingId:roomId}))).status,400);
  assert.deepEqual(calls,[]);
  const response=await entry.tick(make('tick',{roomId,roundId}));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{state:'no_bid'});
  assert.deepEqual(calls,[['scheduler',{roomId,roundId}],
    ['soldkicks_auction_read_exact_room_round',{p_room:roomId,p_round:roundId}],
    ['soldkicks_auction_acquire_mapped_round',{p_room:roomId,p_round:roundId}]]);
});
test('scheduler authorization failure never starts room lookup',async()=>{
  const {entry,calls}=create({authorizeSchedulerRequest:async()=>false});
  assert.equal((await entry.tick(make('tick',{roomId,roundId}))).status,403);
  assert.deepEqual(calls,[]);
});
test('fresh canonical bid uses trusted consent and forwards only a verified buyer to the bid writer',async()=>{
  const scope='acct_onlyseller';
  const consentId='10000000-0000-0000-0000-000000000007';
  const {entry,calls}=create({
    async serviceRpc(name,params){
      checks.push([name,params]);
      switch(name){
        case 'soldkicks_auction_read_bid_retry': return null;
        case 'soldkicks_auction_read_exact_room_round': return {roomId,roundId,state:'open',
          sellerId:'10000000-0000-0000-0000-000000000008',sellerAccount:scope,nextCents:1000,
          openedAt:'2026-12-07T01:00:00Z',closesAt:'2026-12-07T01:30:00Z',serverNow:'2026-12-07T01:20:00Z'};
        case 'soldkicks_auction_reserve_entry': assert.fail('setup-only bidding must not reserve an entry');
        case 'soldkicks_auction_write_verified_bid': return {outcome:'accepted',bidId,amountCents:1100};
        default: assert.fail(name);
      }
    },
    async loadBuyerConsent(params){
      checks.push(['consent',params]);
      return {roundId,buyerId,sellerAccount:scope,acceptedPaymentTerms:true,consentId,
        customerId:'cus_fixtureBuyer',paymentMethodId:'pm_fixtureBuyer'};
    },
  });
  const checks=[];
  assert.deepEqual(await (await entry.bid(make('bid',bid))).json(),{state:'accepted'});
  assert.deepEqual(calls,['viewer',['access',{buyerId,roomId,roundId}]]);
  // No hold provider is bound at all: consent validation goes straight to
  // the bid writer.
  assert.deepEqual(checks.map(c=>c[0]),['soldkicks_auction_read_bid_retry',
    'soldkicks_auction_read_exact_room_round','consent','soldkicks_auction_write_verified_bid']);
  assert.deepEqual(checks[2],['consent',{roundId,buyerId,sellerAccount:scope}]);
  assert.deepEqual(checks.at(-1),['soldkicks_auction_write_verified_bid',
    {p_round:roundId,p_buyer:buyerId,p_bid:bidId,p_amount:1100}]);
});
