import assert from 'node:assert/strict';
import test from 'node:test';
import {readAuctionPreviewScope} from '../src/lib/soldkicks-direct-auction-preview-scope.mjs';
import {handleAuctionPreviewStream} from '../src/lib/soldkicks-direct-auction-preview-stream.mjs';
const roomId='00000000-0000-4000-8000-000000000001';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
 VERCEL_URL:'soldkicks-123456789-extra-a4a9.vercel.app',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
 STRIPE_MODE:'test',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_SyntheticExampleOnly',
 SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_ISOLATION:'approved-isolated-livestream-v1',
 SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_ROOM_ID:roomId,
 SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_API_KEY:'fixturePublicKey',
 SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_APPROVED_APP_KEY:'fixturePublicKey',
 SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_API_SECRET:'fixtureSecretForLocalOnlyNeverHosted'};
const scope=readAuctionPreviewScope(env),cid='livestream:'+roomId;
const request=(body={roomId},origin=scope.origin)=>new Request(scope.origin+'/api/internal/auction-preview-stream',{
 method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
function fixture(actor=scope.hostId,{approved=true,membership=true,verified=true,roomAllowed=true}={}){
 const ops=[];const d={env,loadVerifiedViewer:async()=>({id:actor,emailVerified:verified}),async rpc(name,args){
   ops.push(name);
   if(name==='soldkicks_auction_preview_assert_scope'){
     assert.equal(args.p_host,scope.hostId);assert.deepEqual(args.p_buyers,scope.buyerIds);
     return approved?{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'}:{state:'other'};
   }
   assert.equal(name,'soldkicks_auction_preview_check_room_access');
   assert.equal(args.p_actor,actor);assert.equal(args.p_room,roomId);
   assert.equal(args.p_action,actor===scope.hostId?'status':'view');return roomAllowed;
 },makeStream(key,secret){
  assert.equal(key,env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_API_KEY);
  assert.equal(secret,env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_API_SECRET);
  ops.push('stream');
  return {video:{call(type,id){assert.equal(type,'livestream');assert.equal(id,roomId);return {async get(){
      return {call:{id,cid,type,created_by:{id:scope.hostId}},members:[
        {user_id:scope.hostId,role:'host'},...scope.buyerIds.map(user_id=>({user_id,role:membership?'viewer':'host'}))]};}};}},
    generateCallToken(input){ops.push(input);return 'signedFixtureToken';}};
 }};
 return {d,ops};
}
test('host and buyer get private, short-lived, exact-call tokens with distinct roles',async()=>{
 for(const [id,role] of [[scope.hostId,'host'],[scope.buyerIds[0],'viewer'],[scope.buyerIds[1],'viewer']]){
  const f=fixture(id);const r=await handleAuctionPreviewStream(request(),f.d);
  assert.equal(r.status,200);assert.match(r.headers.get('Cache-Control'),/private, no-store/);
  assert.deepEqual(await r.json(),{state:'ready',apiKey:'fixturePublicKey',token:'signedFixtureToken',
    userId:id,callType:'livestream',callId:roomId,canPublish:role==='host'});
  assert.deepEqual(f.ops.at(-1),{user_id:id,call_cids:[cid],role,validity_in_seconds:300});
 }
});
test('wrong origin, claim overrides, live/deployment mismatch and inherited Stream creds are rejected before any SDK call',async()=>{
 for(const [envOverride,req] of [
  [{},request({roomId},'https://soldkicks.com')],[{},request({roomId,role:'host'})],
  [{VERCEL_ENV:'production'},request()],[{SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_APPROVED_APP_KEY:'another'},request()],
  [{STREAM_API_KEY:env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_API_KEY},request()],
  [{STREAM_API_SECRET:env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STREAM_API_SECRET},request()]
 ]){
  const f=fixture();
  const r=await handleAuctionPreviewStream(req,{...f.d,env:{...env,...envOverride}});
  assert.equal(r.status,404);assert.deepEqual(f.ops,[]);
 }
});
test('unverified membership, denied or wrong-database room, and wrong Stream roles mint no token',async()=>{
 for(const f of [fixture(roomId),fixture(scope.hostId,{verified:false}),fixture(scope.hostId,{approved:false}),
   fixture(scope.buyerIds[0],{roomAllowed:false}),fixture(scope.buyerIds[0],{membership:false})]){
  assert.equal((await handleAuctionPreviewStream(request(),f.d)).status,404);
  assert.ok(!f.ops.some(x=>typeof x==='object'));
 }
});
