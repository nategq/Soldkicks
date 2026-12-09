import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMultiSellerSandboxBrowser} from '../src/lib/soldkicks-multi-seller-auction-sandbox-browser.mjs';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [room,host,buyer,lot,round,bid]=[1,2,3,4,5,6].map(uid);
const hostname='soldkicks-1234abcde-extra-a4a9.vercel.app',origin='https://'+hostname;
const url=origin+'/api/live/direct-auction-sandbox/room';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',VERCEL_URL:hostname,
 VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER:'rehearsal',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:'acct_1UhOA1LgC2aFSiLC',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:'rk_test_'+'q'.repeat(24),
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS:'rehearsal'};
const timer={timerMode:'anti_snipe',durationSeconds:15,incrementCents:200};
const now='2026-12-09T00:00:00Z';
const row={roomId:room,role:'buyer',roundId:round,state:'open',nextCents:1700,canBid:true,readyToBid:true,
 enhancedBidding:true,...timer,serverNow:now,startsAt:now,endsAt:'2026-12-09T00:00:15Z',
 yourMaxCents:2100,currentCents:1500,otherMax:1700,leading:true};
const post=(port,body)=>port.handle(new Request(url,{method:'POST',body:JSON.stringify({roomId:room,...body}),
 headers:{origin,'content-type':'application/json'}}));
function actor(view,forceEnv=env){
 const calls=[];
 const port=buildMultiSellerSandboxBrowser({env:forceEnv,viewer:async()=>({id:view.role==='seller'?host:buyer,emailVerified:true,isAnonymous:false}),
 makeStripe(){throw Error('bid transport must not call Stripe');}, async rpc(name,args){
  calls.push([name,args]);
  if(name.endsWith('browser_actor'))return view;
  if(name.endsWith('browser_draft_enhanced'))return {roomId:room,roundId:round,state:'preparing'};
  if(name.endsWith('browser_payment_frame'))return {...row,state:'sandbox_browser_verified',roundState:'open',
    databaseRef:'uorfkmptxsgwdkezacyc',platform:env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM,origin,livemode:false,
    actorId:buyer,hostId:host,sellerAccount:'acct_FixtureSandbox1'};
  if(name.endsWith('write_verified_max_bid'))return {outcome:'accepted'};
  throw Error('unexpected operation');
 }});
 return {port,calls};
}
test('phase-2 Sandbox routes a strict host config through the migrated private draft RPC only',async()=>{
 const ready=actor({roomId:room,role:'seller',state:'idle',enhancedBidding:true});
 const prep={action:'prepare',listingId:lot,openingCents:1500,...timer};
 assert.equal((await post(ready.port,prep)).status,200);
 assert.equal(ready.calls.at(-1)[0],'soldkicks_auction_multi_test_browser_draft_enhanced');
 assert.equal(ready.calls.at(-1)[1].p_duration_seconds,15);
 assert.equal((await post(ready.port,{...prep,incrementCents:99})).status,404);
 const old=actor({roomId:room,role:'seller',state:'idle'});
 assert.equal((await post(old.port,prep)).status,404);
 const prod=actor({roomId:room,role:'seller',state:'idle',enhancedBidding:true},{...env,VERCEL_ENV:'production'});
 assert.equal((await post(prod.port,prep)).status,404);
 assert.deepEqual(prod.calls,[]);
});
test('phase-2 Sandbox max bids preserve the verified buyer frame and private projection',async()=>{
 const a=actor(row);
 assert.equal((await a.port.view(room)).yourMaxCents,2100);
 assert.equal((await a.port.view(room)).otherMax,undefined);
 const action={action:'max_bid',roundId:round,bidId:bid,maxCents:2400};
 assert.deepEqual(await (await post(a.port,action)).json(),{state:'accepted'});
 assert.deepEqual(a.calls.at(-1),['soldkicks_auction_multi_test_write_verified_max_bid',{p_round:round,p_buyer:buyer,p_bid:bid,p_amount:2400}]);
 const legacy=actor({...row,timerMode:null});
 assert.equal((await post(legacy.port,action)).status,404);
 assert.equal(legacy.calls.some(([name])=>name.endsWith('write_verified_max_bid')),false);
});
