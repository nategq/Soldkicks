import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildMultiSellerLiveBrowser} from '../src/lib/soldkicks-multi-seller-auction-live-browser.mjs';
import {liveAuctionVerificationRoomId} from '../src/lib/soldkicks-live-auction-browser-verification.mjs';
const origin='https://soldkicks.com', url=origin+'/api/live/direct-auction-multi-seller/room';
const U=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const [room,seller,buyer,listing,round,bid]=[1,2,3,4,5,6].map(U);
const ma='acct_Seller123',pl='acct_1UhWcfL3kS8Xmdg8';
const env={VERCEL_ENV:'production',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),NEXT_PUBLIC_APP_URL:origin,
 NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',STRIPE_MODE:'test',
 SOLDKICKS_MULTI_SELLER_AUCTION_BROWSER:'approved',SOLDKICKS_MULTI_SELLER_AUCTION_HOLD_CLEANUP:'approved',SOLDKICKS_MULTI_SELLER_AUCTION_ROOM_FENCE:'installed',SOLDKICKS_MULTI_SELLER_AUCTION_RUNTIME:'approved',
 SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT:'drain',SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY:('rk_live_'+randomBytes(24).toString('hex'))};
const req=(p,source=origin)=>new Request(url,{method:'POST',headers:{origin:source,'content-type':'application/json'},body:JSON.stringify({roomId:room,...p})});
const snapshot={roomLive:true,roomId:room,role:'seller',state:'preparing',roundId:round,sellerId:seller,accountId:ma,
 listingId:listing,listingLabel:'Fixture Shoe',serverNow:'2026-12-09T00:00:00Z',canBid:true,readyToBid:true,readyCount:1,
 lots:[{id:listing,label:'Fixture Shoe',private:'must-not-leak'}]};
const acct={id:ma,livemode:true,type:'standard',country:'US',charges_enabled:true,payouts_enabled:true,details_submitted:true,
 controller:{stripe_dashboard:{type:'full'},fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe'},
 metadata:{profile_id:seller,soldkicks_direct_scope:'soldkicks_live_direct_marketplace_v1'},
 requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]},
 capabilities:{card_payments:'active',transfers:'active'}};
function fixture({actor=seller,row=snapshot,mode=env,account=acct,extraRpc,overrides={}}={}){
 const calls=[]; const stripe={accounts:{async retrieve(x){return x===null?{id:pl,livemode:true}:account;}},...overrides};
 return {calls,port:buildMultiSellerLiveBrowser({env:mode,viewer:async()=>({id:actor,emailVerified:true,isAnonymous:false}),
 makeStripe:()=>stripe, async rpc(name,p){
   calls.push([name,p]);if(name.endsWith('assert_scope'))return {state:'multi_seller_runtime_verified',databaseRef:'aloahvgxogdhyflipppr',
     purpose:'browser',deploymentSha:env.VERCEL_GIT_COMMIT_SHA};
   if(name.endsWith('browser_actor'))return row;
   if(name.endsWith('browser_prepare'))return {roomId:room,roundId:round,state:'preparing'};
   if(extraRpc)return extraRpc(name,p);
   return true;
 }})};
}
test('preview, key alias, and cross-origin requests do not read or write a production round',async()=>{
 for(const mode of [{...env,VERCEL_ENV:'preview'},{...env,STRIPE_SECRET_KEY:env.SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY},env]){
  const {port,calls}=fixture({mode});
  assert.equal((await port.handle(req({action:'start',roundId:round},'https://elsewhere.invalid'))).status,404);
  assert.deepEqual(calls,[]);
 }
});
test('a different attested Git commit never reads or writes room state',async()=>{
 const {port,calls}=fixture({mode:{...env,VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)}});
 assert.equal((await port.handle(req({action:'start',roundId:round}))).status,404);
 assert.deepEqual(calls.map(x=>x[0]),['soldkicks_auction_multi_live_assert_scope']);
});
test('the owner verification room never enters the real auction browser handler',async()=>{
 const {port,calls}=fixture({row:{...snapshot,roomId:liveAuctionVerificationRoomId}});
 assert.equal(await port.view(liveAuctionVerificationRoomId),null);
 for(const action of [{action:'start'},{action:'setup',consentVersion:'soldkicks-direct-auction-card-v1'},
   {action:'bid',bidId:bid,amountCents:500}]){
   assert.equal((await port.handle(req({...action,roomId:liveAuctionVerificationRoomId,roundId:round}))).status,404);
 }
 assert.deepEqual(calls,[]);
});
test('host stages exact listing and publishes an exact ready round after fresh seller verification',async()=>{
 const {port,calls}=fixture();
 assert.deepEqual((await port.view(room)).lots,[{id:listing,label:'Fixture Shoe'}]);
 assert.equal((await port.view(room)).accountId,undefined);
 assert.equal((await (await port.handle(req({action:'prepare',listingId:listing,openingCents:500}))).json()).state,'preparing');
 assert.equal((await (await port.handle(req({action:'start',roundId:round}))).json()).state,'open');
 assert.deepEqual(calls.at(-1),['soldkicks_auction_multi_live_publish',{p_room:room,p_actor:seller,p_round:round}]);
 assert.equal((await port.handle(req({action:'start',roundId:U(18)}))).status,404);
 assert.equal((await port.handle(req({action:'start',roundId:round,accountId:'acct_injected'}))).status,404);
 const mismatch=fixture({account:{...acct,id:'acct_wrong'}});
 assert.equal((await mismatch.port.handle(req({action:'start',roundId:round}))).status,404);
 assert.equal(mismatch.calls.some(([n])=>n.endsWith('publish')),false);
});
test('verified card and shipping allow an exact idempotent bid without calling Stripe',async()=>{
 const row={...snapshot,role:'buyer',state:'open',startsAt:'2026-12-09T00:00:00Z',endsAt:'2026-12-09T00:05:00Z',nextCents:500};
 const unsafe=fixture({actor:buyer,row,mode:{...env,SOLDKICKS_MULTI_SELLER_AUCTION_HOLD_CLEANUP:undefined}});
 assert.equal((await (await unsafe.port.handle(req({action:'bid',roundId:round,bidId:bid,amountCents:500}))).json()).state,'accepted');
 assert.equal(unsafe.calls.some(([n])=>n.endsWith('write_bid')),true);
 const safe=fixture({actor:buyer,row:{...row,entryReleased:true}});
 for(let i=0;i<2;i++)assert.equal((await (await safe.port.handle(req({action:'bid',roundId:round,bidId:bid,amountCents:500}))).json()).state,'accepted');
 assert.deepEqual(safe.calls.at(-1),['soldkicks_auction_multi_live_write_bid',{p_round:round,p_buyer:buyer,p_bid:bid,p_cents:500}]);
});
