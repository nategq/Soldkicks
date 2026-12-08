import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

const roomId='a0000000-0000-4000-8000-000000000001';
const sellerId='b0000000-0000-4000-8000-000000000001';
const otherId='b0000000-0000-4000-8000-000000000002';
const itemId='c0000000-0000-4000-8000-000000000001';
const state=globalThis.__soldkicksRoomRehearsal={};
function reset(){
  Object.assign(state,{calls:[],user:{id:sellerId},verified:true,banned:false,inventory:true,
    winnerSandbox:true,winnerEntry:false,cleanupBlocked:false,room:null});
}
const encoded=s=>'data:text/javascript,'+encodeURIComponent(s);
const urls={
  '@/lib/server':encoded(`const s=globalThis.__soldkicksRoomRehearsal;
    export class RequestError extends Error { constructor(message,status){super(message);this.status=status;} }
    export const endpoint=(fn,allowGuest=false)=>async request=>{
      if(!s.user&&!allowGuest)return Response.json({error:'Sign in'},{status:401});
      try{return Response.json(await fn(request));}catch(e){return Response.json({error:e.message},{status:e.status??500});}
    };
    export const account=async()=>({id:s.user.id,username:'fixture',seller_verified:s.verified});
    export const viewer=async()=>s.user;
    export const requireMarketplaceAccess=async()=>{s.calls.push(['trade access']);};
    export const admin=()=>({
      from(table){
        let added=null;const eq={};
        const row=()=>s.room&&Object.keys(eq).every(k=>s.room[k]===eq[k])?s.room:null;
        const query={select(){return query;},eq(k,v){eq[k]=v;return query;},neq(){return query;},in(){return query;},is(){return query;},
          insert(fields){added={...fields,id:'${roomId}',status:'preparing'};return query;},
          maybeSingle(){return {data:row()};},
          single(){if(added){s.room=added;s.calls.push(['insert room']);}return {data:row()};},
          limit(){s.calls.push(['verify queued listing']);return {data:s.inventory?[{id:'${itemId}'}]:[]};},
        };
        if(table!=='live_streams'&&table!=='sneaker_listings')throw Error('Unexpected database table');
        return query;
      },
      async rpc(name,args){
        s.calls.push([name,args]);
        if(name==='start_marketplace_live_room'){s.room.status='live';return {data:true};}
        if(name==='soldkicks_requeue_ended_preparations_qa')return {data:null};
        if(name==='soldkicks_finish_rehearsal_room_qa'){
          if(s.cleanupBlocked)return {data:null};
          s.room.status='ended';s.room.pinned_listing_id=null;
          return {data:{listingRequeued:true}};
        }
        throw Error('Unexpected RPC');
      },
    });
    export const video=()=>({
      upsertUsers:async users=>{s.calls.push(['video user',users]);},
      video:{call(type,id){
        s.calls.push(['video room',type,id]);return {
          async getOrCreate(args){s.calls.push(['video prepare',args]);},
          async goLive(){s.calls.push(['video go live']);},
          async end(){s.calls.push(['video ended']);},
        };
      }},
      generateUserToken(args){s.calls.push(['anonymous token',args]);return 'synthetic spectator token';},
      generateCallToken(args){s.calls.push(['room token',args]);return 'synthetic room token';},
    });`),
  '@/lib/marketplace-moderation':encoded(`export async function assertMarketplaceCanBroadcast(){
    const s=globalThis.__soldkicksRoomRehearsal;
    if(s.banned){const e=Error('Restricted');e.status=403;throw e;}
  }`),
  '@/lib/seller-direct-auction-winner-charge.mjs':encoded(`export const winnerAuctionPreview=()=>
    globalThis.__soldkicksRoomRehearsal.winnerSandbox;
    export const winnerRehearsalEntry=()=>globalThis.__soldkicksRoomRehearsal.winnerEntry;`),
  '@/lib/live-auction-payment':encoded(`const mark=()=>{
    globalThis.__soldkicksRoomRehearsal.calls.push(['payment']);throw Error('No payment call is allowed');
  };
  export const auctionPayEnabled=()=>false;
  export const processLiveWinner=mark;
  export const releaseNow=mark;`),
};
const hook=registerHooks({resolve(spec,ctx,next){
  return next(/\/api\/(?:rooms|stream-token)\/route\.ts$/.test(ctx.parentURL??'')&&spec in urls?urls[spec]:spec,ctx);
}});
const {POST:rooms}=await import('../src/app/api/rooms/route.ts');
const {POST:streamToken}=await import('../src/app/api/stream-token/route.ts');
hook.deregister();
const post=(route,data)=>route(new Request('https://fixture.soldkicks.invalid',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
}));

test('synthetic verified host can prepare and start with queued inventory without a payment call',async()=>{
  reset();
  const p=await post(rooms,{action:'prepare',title:'Sandbox practice only'});
  assert.equal(p.status,200);
  assert.equal((await p.json()).status,'preparing');
  assert.equal((await post(rooms,{action:'start',roomId})).status,200);
  assert.equal(state.room.status,'live');
  assert.deepEqual(state.calls.map(x=>x[0]),['insert room','video user','video room','video prepare',
    'video room','verify queued listing','video go live','start_marketplace_live_room']);
});
test('unverified host or host with no queued inventory cannot go live',async()=>{
  reset();state.verified=false;
  assert.equal((await post(rooms,{action:'prepare',title:'Do not open'})).status,403);
  assert.deepEqual(state.calls,[]);
  reset();state.room={id:roomId,seller_id:sellerId,status:'preparing'};state.inventory=false;
  assert.equal((await post(rooms,{action:'start',roomId})).status,409);
  assert.ok(!state.calls.some(x=>x[0]==='video go live'||x[0]==='payment'));
});
test('isolated rehearsal host can go live with no queued sneaker; neither payment nor auction opens',async()=>{
  reset();state.winnerEntry=true;state.inventory=false;
  assert.equal((await post(rooms,{action:'prepare',title:'Sandbox video only'})).status,200);
  assert.equal((await post(rooms,{action:'start',roomId})).status,200);
  assert.equal(state.room.status,'live');
  assert.ok(state.calls.some(x=>x[0]==='video go live'));
  assert.ok(!state.calls.some(x=>x[0]==='verify queued listing'||x[0]==='payment'));
});
test('Sandbox End Stream calls only exact cleanup then closes video; repeat and open round are safe',async()=>{
  reset();state.winnerEntry=true;state.room={id:roomId,seller_id:sellerId,status:'live',pinned_listing_id:itemId};
  state.cleanupBlocked=true;
  assert.equal((await post(rooms,{action:'end',roomId})).status,409);
  assert.deepEqual(state.calls.map(x=>x[0]),['soldkicks_finish_rehearsal_room_qa']);
  state.cleanupBlocked=false;
  for(let i=0;i<2;i++){
    const result=await post(rooms,{action:'end',roomId});
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{id:roomId,listingRequeued:true});
  }
  assert.deepEqual(state.calls.map(x=>x[0]),['soldkicks_finish_rehearsal_room_qa',
    'soldkicks_finish_rehearsal_room_qa','video room','video ended',
    'soldkicks_finish_rehearsal_room_qa','video room','video ended']);
});
test('winner rehearsal gate blocks legacy flash, pin and settlement controls',async()=>{
  reset();state.room={id:roomId,seller_id:sellerId,status:'live'};
  for(const input of [
    {action:'start_flash',roomId,listingId:itemId,seconds:30,priceCents:500},
    {action:'end_flash',roomId,listingId:itemId},
  ])assert.equal((await post(rooms,input)).status,409);
  assert.deepEqual(state.calls,[]);
});
test('viewer gets only anonymous stream identity; exact owner gets room-bound token',async()=>{
  reset();state.user=null;
  const r=await post(streamToken,{spectator:true,roomId});
  assert.deepEqual((await r.json()).user,{type:'anonymous'});
  assert.equal((await post(streamToken,{spectator:false,roomId})).status,401);
  assert.deepEqual(state.calls.map(x=>x[0]),['anonymous token']);
  state.user={id:otherId};state.room={id:roomId,seller_id:sellerId,status:'live'};
  assert.equal((await post(streamToken,{spectator:false,roomId})).status,403);
  state.user={id:sellerId};
  assert.equal((await post(streamToken,{spectator:false,roomId})).status,200);
  assert.deepEqual(state.calls.at(-1),['room token',{user_id:sellerId,call_cids:['livestream:'+roomId],validity_in_seconds:900}]);
});
