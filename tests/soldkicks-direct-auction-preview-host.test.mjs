import test from 'node:test';
import assert from 'node:assert/strict';
import {readAuctionPreviewScope} from '../src/lib/soldkicks-direct-auction-preview-scope.mjs';
import {buildHostedAuctionPreviewHost} from '../src/lib/soldkicks-direct-auction-preview-host.mjs';

const roomId='10000000-0000-4000-8000-000000000001';
const roundId='10000000-0000-4000-8000-000000000002';
const scope=readAuctionPreviewScope({VERCEL_ENV:'preview',VERCEL_URL:'soldkicks-ab1234cd-extra-a4a9.vercel.app',
  VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',
  STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_SYNTHETICSYNTHETIC'});
const {hostId,sellerAccountId,buyerIds}=scope;
const common={roomId,hostId,sellerAccountId};
function ports(){
  const calls=[];
  const p=buildHostedAuctionPreviewHost({scope,rpc:async (name,args)=>{calls.push([name,args]);return true;}});
  return {p,calls};
}
test('private sandbox roster and action roles are exact before room lookup',async()=>{
  const {p,calls}=ports();
  assert.equal(await p.checkRoomAccess({...common,actorId:buyerIds[0],action:'start'}),false);
  assert.equal(await p.checkRoomAccess({...common,actorId:hostId,action:'shipping'}),false);
  assert.equal(await p.checkRoomAccess({...common,actorId:roomId,action:'view'}),false);
  assert.equal(await p.checkRoomAccess({...common,actorId:hostId,sellerAccountId:'acct_other',action:'view'}),false);
  assert.deepEqual(calls,[]);
  assert.equal(await p.checkRoomAccess({...common,actorId:buyerIds[0],action:'view'}),true);
  assert.deepEqual(calls[0],['soldkicks_auction_preview_check_room_access',{
    p_room:roomId,p_actor:buyerIds[0],p_host:hostId,p_account:sellerAccountId,p_action:'view',
  }]);
});
test('host work has no caller-provided account, seller or invitation override',async()=>{
  const {p,calls}=ports();
  assert.deepEqual(await p.host({...common,actorId:buyerIds[0],action:'start',roundId}),{state:'unavailable'});
  assert.deepEqual(calls,[]);
  await p.host({...common,actorId:hostId,action:'start',roundId,buyerId:buyerIds[0]});
  assert.deepEqual(calls[0],['soldkicks_auction_preview_pilot_host',{
    p_room:roomId,p_actor:hostId,p_host:hostId,p_account:sellerAccountId,p_operation:'start',
    p_round:roundId,p_listing:null,p_opening:null,
  }]);
});

test('actual Next route defaults closed even with every rehearsal setting in production',async()=>{
  const settings={VERCEL_ENV:'production',VERCEL_URL:'soldkicks-ab1234cd-extra-a4a9.vercel.app',
    VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',
    STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
    SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_SYNTHETICSYNTHETIC'};
  const before=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
  Object.assign(process.env,settings);
  try{
    const {GET,POST}=await import('../src/app/api/live/direct-auction/route.ts');
    const url=scope.origin+'/api/live/direct-auction';
    const get=await GET(new Request(url+'?roomId='+roomId));
    assert.equal(get.status,404);
    assert.equal(get.headers.get('cache-control'),'private, no-store');
    const post=await POST(new Request(url,{method:'POST',headers:{origin:scope.origin,'content-type':'application/json'},
      body:JSON.stringify({action:'start',roomId,roundId})}));
    assert.equal(post.status,404);
  }finally{
    for(const [k,v] of Object.entries(before))if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
});
