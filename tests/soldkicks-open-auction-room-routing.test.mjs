import test from 'node:test';
import assert from 'node:assert/strict';
import {buildOpenAuctionRoomRouting} from '../src/lib/soldkicks-open-auction-room-routing.mjs';
const key=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const ra=key(10),rb=key(11),sa=key(20),sb=key(21),buyer=key(22),a=key(30),b=key(31),la=key(40),lb=key(41);
const accountA='acct_SellerAlpha1',accountB='acct_SellerBeta2';
const room=(id,ownerId)=>({id,ownerId,status:'live',kind:'independent',moderated:false,ordinaryAuctionPinned:false});
const round=(roomId,roundId,listingId,sellerId,sellerAccount)=>({roomId,roundId,listingId,sellerId,sellerAccount,
  immutable:true,commissionBasisPoints:700,kind:'independent',state:'preparing'});
const denied={state:'unavailable',paymentsEnabled:false};
function fixture(){
  let actor={id:sa,emailVerified:true,isAnonymous:false};
  const rooms=new Map([[ra,room(ra,sa)],[rb,room(rb,sb)]]);
  const rounds=new Map([[ra,round(ra,a,la,sa,accountA)],[rb,round(rb,b,lb,sb,accountB)]]);
  const bindings=new Map([[sa,accountA],[sb,accountB]]);
  const grants=new Map([[ra,{roomId:ra,roundId:a,actorId:buyer,sellerId:sa,sellerAccount:accountA,
    kind:'buyer',allowed:true,maySetup:true,cardReady:true,shippingReady:true}]]);
  const eligibleReads=[];
  const route=buildOpenAuctionRoomRouting({verifiedActor:async()=>actor,readRoom:async id=>rooms.get(id),
    readFrozenRound:async({roomId})=>rounds.get(roomId),readActorGrant:async({roomId})=>grants.get(roomId),
    evaluateCurrentSeller:async id=>{eligibleReads.push(id);const stripe=bindings.get(id);
      return stripe?{state:'eligible',sellerId:id,sellerAccount:stripe,commissionBasisPoints:700}:null;},
    readOwnedQueuedSneaker:async({listingId})=>({id:listingId,sellerId:listingId===la?sa:sb,kind:'independent',status:'queued',
      listingType:'live_auction',physicalPhoto:true,official:false,dropship:false,moderated:false})});
  return {route,rooms,rounds,bindings,grants,eligibleReads,as:id=>{actor={...actor,id};},actorPatch:x=>{actor={...actor,...x};}};
}
test('two legitimate hosts resolve independent room owners; neither can prepare or start for the other',async()=>{
  const x=fixture();
  assert.deepEqual(await x.route({action:'start',roomId:ra,roundId:b}),denied);
  assert.deepEqual(await x.route({action:'start',roomId:rb,roundId:b}),denied);
  assert.equal(x.eligibleReads.length,0);
  assert.equal((await x.route({action:'start',roomId:ra,roundId:a})).sellerAccount,accountA);
  x.as(sb);
  const z=await x.route({action:'start',roomId:rb,roundId:b});
  assert.equal(z.sellerAccount,accountB);assert.equal(z.commissionBasisPoints,700);assert.equal(z.paymentsEnabled,false);
  x.rounds.delete(rb);
  assert.deepEqual(await x.route({action:'prepare',roomId:rb,listingId:la,openingBidCents:1500}),denied);
  assert.deepEqual(await x.route({action:'prepare',roomId:rb,listingId:lb,openingBidCents:1500,sellerAccount:accountA}),denied);
  assert.deepEqual(await x.route({action:'prepare',roomId:rb,listingId:lb,openingBidCents:1500}),
    {state:'eligible',role:'host',roomId:rb,sellerId:sb,sellerAccount:accountB,commissionBasisPoints:700,
      paymentsEnabled:false,listingId:lb,openingBidCents:1500});
});
test('wrong-account buyer grants and mutable account changes cannot move setup, shipping or bids',async()=>{
  const x=fixture();x.as(buyer);
  for(const action of ['setup','shipping','bid'])assert.deepEqual(await x.route({action,roomId:rb,roundId:b}),denied);
  x.grants.set(rb,{...x.grants.get(ra),roomId:rb,roundId:b,sellerId:sb}); // Account still A.
  assert.deepEqual(await x.route({action:'setup',roomId:rb,roundId:b}),denied);
  assert.deepEqual(await x.route({action:'view',roomId:rb}),denied);
  assert.deepEqual(await x.route({action:'bid',roomId:ra,roundId:a}),denied);
  assert.equal((await x.route({action:'setup',roomId:ra,roundId:a})).sellerAccount,accountA);
  x.rounds.get(ra).state='open';x.grants.get(ra).shippingReady=false;
  assert.deepEqual(await x.route({action:'bid',roomId:ra,roundId:a}),denied);
  x.grants.get(ra).shippingReady=true;
  assert.equal((await x.route({action:'bid',roomId:ra,roundId:a})).sellerAccount,accountA);
  x.bindings.set(sa,accountB);
  assert.deepEqual(await x.route({action:'bid',roomId:ra,roundId:a}),denied);
  assert.deepEqual(await x.route({action:'view',roomId:ra}),
    {state:'eligible',role:'buyer',roomId:ra,roundId:a,roundState:'open',paymentsEnabled:false});
});
test('moderation, current ordinary pins, closed phase and anonymous sessions fail safely',async()=>{
  const x=fixture();
  x.bindings.delete(sa);
  assert.deepEqual(await x.route({action:'start',roomId:ra,roundId:a}),denied);
  assert.equal((await x.route({action:'cancel',roomId:ra,roundId:a})).paymentsEnabled,false);
  assert.equal((await x.route({action:'end',roomId:ra})).state,'eligible');
  x.rounds.get(ra).state='settling';
  assert.deepEqual(await x.route({action:'cancel',roomId:ra,roundId:a}),denied);
  assert.deepEqual(await x.route({action:'end',roomId:ra}),denied);
  x.rooms.get(ra).ordinaryAuctionPinned=true;
  assert.deepEqual(await x.route({action:'view',roomId:ra}),denied);
  x.rooms.get(ra).ordinaryAuctionPinned=false;
  x.rooms.get(ra).moderated=true;
  assert.deepEqual(await x.route({action:'view',roomId:ra}),denied);
  x.rooms.get(ra).moderated=false;x.actorPatch({isAnonymous:true});
  assert.deepEqual(await x.route({action:'view',roomId:ra}),denied);
});
