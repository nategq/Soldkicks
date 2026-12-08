import test from 'node:test';
import assert from 'node:assert/strict';
import {composeAuctionSandbox} from '../scripts/soldkicks-compose-auction-sandbox.mjs';
import {readAuctionPreviewScope} from '../src/lib/soldkicks-direct-auction-preview-scope.mjs';
import {handlePreviewAuctionChat} from '../src/lib/soldkicks-direct-auction-preview-chat.mjs';

const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
 VERCEL_URL:'soldkicks-abcdefgh-extra-a4a9.vercel.app',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
 STRIPE_MODE:'test',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_syntheticAuctionFixtureOnly'};
const scope=readAuctionPreviewScope(env);
const outsider='00000000-0000-4000-8000-000000000030', room='00000000-0000-4000-8000-000000000031';
const endpoint=scope.origin+'/api/live/direct-auction/chat';
const ids=[scope.hostId,...scope.buyerIds];
const req=(method,body,query='',headers={})=>new Request(endpoint+query,{method,
 headers:{origin:scope.origin,'content-type':'application/json',...headers},...(method==='POST'?{body:JSON.stringify(body)}:{})});
const send=(actor,options={},roomId=room,text='Hello room')=>handlePreviewAuctionChat(req('POST',{roomId,text}),{...options,scope,
 viewVerifiedSession:async()=>({id:actor,emailVerified:true})});
const list=(actor,rpc,after='')=>handlePreviewAuctionChat(req('GET',null,'?roomId='+room+after),{scope,rpc,
 viewVerifiedSession:async()=>({id:actor,emailVerified:true})});
const post=(actor,rpc,text)=>send(actor,{rpc},room,text);

test('actual private chat handler uses only approved Sandbox scope and same-origin, strips opaque fields',async()=>{
 const calls=[];
 const rpc=async(name,args)=>{
  calls.push([name,args]);
  if(name.endsWith('assert_scope'))return {state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'};
  assert.equal(args.p_actor,ids[1]);
  return {state:'sent',message:{id:'9',createdAt:'2026-12-08T20:00:00Z',role:'buyer-1',text:'Hey',actorId:ids[1]}};
 };
 for(const wrong of [null,readAuctionPreviewScope({...env,VERCEL_ENV:'production'}),{...scope}]){
  const res=await handlePreviewAuctionChat(req('POST',{roomId:room,text:'Hey'}),{scope:wrong,rpc,
   viewVerifiedSession:async()=>{assert.fail('disabled context used session');}});
  assert.equal(res.status,404);
 }
 assert.equal((await send(outsider,{rpc})).status,404);
 assert.equal((await handlePreviewAuctionChat(req('POST',{roomId:room,text:'Hey'},'',{origin:'https://foreign.invalid'}),{scope,rpc})).status,404);
 assert.equal((await handlePreviewAuctionChat(req('POST',{roomId:room,text:'Hey',role:'host'}),{
  scope,rpc,viewVerifiedSession:async()=>({id:ids[1],emailVerified:true})})).status,400);
 assert.equal(calls.length,0);
 const sent=await post(ids[1],rpc,'Hey');
 assert.equal(sent.headers.get('Cache-Control'),'private, no-store');
 assert.deepEqual(await sent.json(),{message:{id:'9',createdAt:'2026-12-08T20:00:00Z',role:'buyer-1',text:'Hey'}});
});

test('composed private SQL round-trip enforces roster, ordering, text/velocity limits, private history and live room',async t=>{
 const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
 const db=new PGlite();t.after(()=>db.close());
 await db.exec("create role anon;create role authenticated;create role service_role;create table public.live_chat(sentinel text);insert into public.live_chat values('legacy stays');set soldkicks.preview_install_scope='uorfkmptxsgwdkezacyc:stripe-test:auction-preview-v1'");
 await db.exec(composeAuctionSandbox());
 await db.query("insert into soldkicks_auction_preview.live_streams values($1,$2,'preparing',null,null)",[room,ids[0]]);
 const rpc=async(name,args)=>{
   const all=Object.values(args);
   return (await db.query('select public.'+name+'('+all.map((_,i)=>'$'+(i+1)).join(',')+') as v',all)).rows[0].v;
 };
 assert.equal((await list(ids[0],rpc)).status,404);
 assert.equal((await rpc('soldkicks_auction_preview_pilot_host',{p_room:room,p_actor:ids[0],p_host:ids[0],p_account:scope.sellerAccountId,p_operation:'open_broadcast'})).state,'live');
 await db.exec('set role service_role');
 assert.deepEqual(await (await list(ids[0],rpc)).json(),{messages:[]});
 await assert.rejects(db.query('select actor_id from soldkicks_auction_preview.fixture_chat'),/permission denied/);
 const chat=async(actor,text)=>await (await post(actor,rpc,text)).json();
 for(const [i,actor] of ids.entries()){
   const {message}=await chat(actor,['Hello guests','Hi host','Ready when you are'][i]);
   assert.deepEqual(Object.keys(message).sort(),['createdAt','id','role','text']);
   assert.equal(message.role,['host','buyer-1','buyer-2'][i]);
 }
 const cursor=(await (await list(ids[2],rpc,'&after=1')).json()).messages;
 assert.deepEqual(cursor.map(m=>m.id),['2','3']);
 const full=await (await list(ids[0],rpc)).json();
 assert.equal(full.messages.length,3);
 assert.doesNotMatch(JSON.stringify(full),new RegExp(ids.join('|')));
 assert.equal((await post(ids[0],rpc,'x'.repeat(301))).status,400);
 assert.equal((await post(ids[0],rpc,'line\nbreak')).status,400);
 assert.equal((await post(ids[0],rpc,'bid\u202eflip')).status,400);
 assert.equal((await send(ids[0],{rpc},outsider)).status,404);
 for(let i=0;i<4;i++)assert.equal((await post(ids[0],rpc,'Test '+i)).status,200);
 const blocked=await post(ids[0],rpc,'Too fast');
 assert.equal(blocked.status,429);
 assert.equal(blocked.headers.get('Retry-After'),'30');
 assert.equal((await post(ids[1],rpc,'Separate rate lane')).status,200);
 await db.exec('reset role; set role authenticated');
 await assert.rejects(rpc('soldkicks_auction_preview_chat_list',{p_room:room,p_actor:ids[0],p_host:ids[0],p_account:scope.sellerAccountId,p_after:null}),/permission denied/);
 await db.exec('reset role');
 await db.query("update soldkicks_auction_preview.live_streams set status='ended' where id=$1",[room]);
 assert.equal((await list(ids[0],rpc)).status,404);
 assert.equal((await post(ids[1],rpc,'Room closed')).status,404);
 assert.deepEqual((await db.query('select * from public.live_chat')).rows,[{sentinel:'legacy stays'}]);
});
