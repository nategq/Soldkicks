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

const enhancedMode={...env,SOLDKICKS_MULTI_SELLER_AUCTION_PHASE2:'enabled'};
const enhancedSettings={timerMode:'anti_snipe',durationSeconds:15,incrementCents:200};
const capRow={...snapshot,...enhancedSettings,enhancedBidding:true,role:'buyer',state:'open',
 startsAt:'2026-12-09T00:00:00Z',endsAt:'2026-12-09T00:00:20Z',nextCents:700,currentCents:500,
 yourMaxCents:1100,leading:true,otherMaxCents:900,capRows:[{amountCents:900}]};

test('Batch 1 timer options require a migrated room and explicit opt-in, with strict allowed values',async()=>{
 const action={action:'prepare',listingId:listing,openingCents:500,...enhancedSettings};
 const supported={...snapshot,enhancedBidding:true};
 const f=fixture({mode:enhancedMode,row:supported,extraRpc:name=>name.endsWith('browser_prepare_v2')?
  {roomId:room,roundId:round,state:'preparing'}:true});
 assert.equal((await f.port.view(room)).enhancedBidding,true);
 assert.equal((await (await f.port.handle(req(action))).json()).state,'preparing');
 assert.deepEqual(f.calls.at(-1),['soldkicks_auction_multi_live_browser_prepare_v2',{
  p_room:room,p_actor:seller,p_listing:listing,p_opening:500,p_timer_mode:'anti_snipe',p_duration_seconds:15,p_increment_cents:200}]);
 for(const invalid of [{durationSeconds:14},{timerMode:'unknown'},{incrementCents:99},{closesAt:'2099-01-01'}]){
  assert.equal((await f.port.handle(req({...action,...invalid}))).status,404);
 }
 for(const opts of [{mode:env,row:supported},{mode:enhancedMode,row:snapshot}]){
  const off=fixture(opts);
  assert.equal((await off.port.handle(req(action))).status,404);
  assert.equal(off.calls.some(([n])=>n.endsWith('browser_prepare_v2')),false);
 }
});

test('max bid uses only the authenticated buyer, exposes no other cap, and makes no Stripe call',async()=>{
 const action={action:'max_bid',roundId:round,bidId:bid,maxCents:1700};
 const f=fixture({actor:buyer,mode:enhancedMode,row:capRow,overrides:{accounts:{retrieve(){throw Error('max buy must not access Stripe');}}}});
 const view=await f.port.view(room);
 assert.equal(view.yourMaxCents,1100);
 assert.equal(view.currentCents,500);
 assert.equal(view.timerMode,'anti_snipe');
 assert.equal(view.endsAt,'2026-12-09T00:00:20.000Z');
 assert.equal(view.otherMaxCents,undefined);
 assert.equal(view.capRows,undefined);
 assert.equal((await (await f.port.handle(req(action))).json()).state,'accepted');
 assert.deepEqual(f.calls.at(-1),['soldkicks_auction_multi_live_write_bid_v2',{p_round:round,p_buyer:buyer,p_bid:bid,p_cents:1700,p_max:true}]);
 assert.equal((await f.port.handle(req({...action,buyerId:seller}))).status,404);
 assert.equal((await f.port.handle(req({...action,maxCents:1700.5}))).status,404);
 assert.equal((await f.port.handle(req({...action,roundId:U(38)}))).status,404);
 const notReady=fixture({actor:buyer,mode:enhancedMode,row:{...capRow,readyToBid:false}});
 assert.equal((await (await notReady.port.handle(req(action))).json()).state,'verification_pending');
 assert.equal(notReady.calls.some(([n])=>n.endsWith('write_bid_v2')),false);
 const oldDeployment=fixture({actor:buyer,mode:env,row:capRow});
 assert.equal((await oldDeployment.port.handle(req(action))).status,404);
 const sellerView=await fixture({mode:enhancedMode,row:{...capRow,role:'seller'}}).port.view(room);
 assert.equal(sellerView.yourMaxCents,undefined);
});
test('definitive failure status is seller-only and cannot appear while payment is pending',async()=>{
 const read=async(state,sellerPaymentFailure,actor=seller)=>fixture({actor,row:{...snapshot,state,sellerPaymentFailure,
   role:actor===seller?'seller':'buyer',roundId:state==='idle'?null:round}}).port.view(room);
 assert.equal((await read('closed','relist_pending')).sellerPaymentFailure,'relist_pending');
 assert.equal((await read('idle','relist_ready')).sellerPaymentFailure,'relist_ready');
 assert.equal((await read('closed','relist_pending',buyer)).sellerPaymentFailure,undefined);
 assert.equal((await read('settling','relist_pending')).sellerPaymentFailure,undefined);
 assert.equal((await read('closed','relist_ready')).sellerPaymentFailure,undefined);
});
test('seller cannot start or prepare an ended broadcast while viewing failure notice',async()=>{
 const {port,calls}=fixture({row:{...snapshot,roomLive:false,state:'closed',sellerPaymentFailure:'relist_pending'}});
 assert.equal((await port.view(room)).sellerPaymentFailure,'relist_pending');
 assert.equal((await port.handle(req({action:'prepare',listingId:listing,openingCents:500}))).status,404);
 assert.equal((await port.handle(req({action:'start',roundId:round}))).status,404);
 assert.equal(calls.some(([name])=>!name.endsWith('assert_scope')&&!name.endsWith('browser_actor')),false);
});
