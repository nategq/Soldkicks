import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import test from 'node:test';

// Community room wiring (integration continuation §1): room is validated on
// every request, but only reaches the database behind the Phase 12 rooms
// double gate. Flag off must stay byte-identical to the legacy route.

const primaryHost='https://soldkicks-community-preview.vercel.app';
const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
const sender='33333333-3333-4333-8333-333333333333';
const other='44444444-4444-4444-8444-444444444444';
const threadId='55555555-5555-4555-8555-555555555555';
const listingId='66666666-6666-4666-8666-666666666666';
const signed={id:sender,email:'member@soldkicks-sandbox.invalid',email_confirmed_at:'2026-12-05'};
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-community-preview',NEXT_PUBLIC_SUPABASE_URL:sandbox,NEXT_PUBLIC_SUPABASE_ANON_KEY:'placeholder',SOLDKICKS_COMMUNITY_PREVIEW:'enabled'};
const state={};
const services={
  RequestError:class RequestError extends Error{constructor(msg,status=400){super(msg);this.status=status;}},
  validRequestOrigin:r=>r.headers.get('origin')===primaryHost,
  db:async()=>({
    auth:{getUser:async()=>({data:{user:state.user}})},
    rpc:(name,args)=>{
      state.rpc.push({name,args});
      if(name==='my_marketplace_profile')return {maybeSingle:async()=>({data:{seller_verified:false}})};
      if(name==='community_messages'||name==='community_room_messages')
        return Promise.resolve({data:state.messages,error:null});
      if(name==='community_available_listing_ids')return Promise.resolve({data:[],error:null});
      if(name==='community_act'||name==='community_send_room_message')
        return Promise.resolve({data:1,error:null});
      if(name==='community_dm_inbox')return Promise.resolve({data:state.threads,error:null});
      if(name==='community_dm_messages')return Promise.resolve({data:state.dmMessages,error:null});
      if(name==='community_room_pins')return Promise.resolve({data:state.pins,error:null});
      if(name==='community_mutes')return Promise.resolve({data:state.mutes,error:null});
      if(name==='community_search_messages')return Promise.resolve({data:state.search,error:null});
      if(name==='community_dm_open')return Promise.resolve({data:threadId,error:null});
      if(name==='community_dm_send')return Promise.resolve({data:42,error:null});
      if(['community_dm_mark_read','community_room_pin','community_mute_room','community_mute_author'].includes(name))
        return Promise.resolve({data:true,error:null});
      throw new Error('unexpected RPC '+name);
    },
    from:()=>{throw new Error('unexpected table read');},
  }),
  admin:()=>{throw new Error('admin client must not be used');},
};
globalThis.__soldkicksCommunityRoomsTest=services;
registerHooks({resolve(specifier,context,next){
  if(specifier==='server-only')return {url:'data:text/javascript,export {}',shortCircuit:true};
  if(specifier==='@/lib/server'||(specifier==='./server'&&context.parentURL?.endsWith('/community-server.ts')))
    return {url:'data:text/javascript,'+encodeURIComponent('const api=globalThis.__soldkicksCommunityRoomsTest;export const {RequestError,validRequestOrigin,db,admin}=api;'),shortCircuit:true};
  if(specifier.startsWith('@/'))return next(new URL('../src/'+specifier.slice(2)+'.ts',import.meta.url).href,context);
  if(specifier.startsWith('./')&&context.parentURL?.includes('/community-')&&!specifier.includes('.ts')&&!specifier.endsWith('.mjs'))
    return next(new URL(specifier+'.ts',context.parentURL).href,context);
  return next(specifier,context);
}});
const {GET,POST}=await import('../src/app/api/community/route.ts');
const {communityAction,communityPhase12FeatureEnabled,communityRoomQuery}=await import('../src/lib/community-contract.ts');
const get=(path='/api/community')=>new Request(primaryHost+path);
const post=body=>new Request(primaryHost+'/api/community',{
  method:'POST',headers:{'Content-Type':'application/json',origin:primaryHost},body:JSON.stringify(body),
});
const row=overrides=>({id:9,body:'pair',author_id:sender,username:'member',role:'buyer',
  reply_to:null,listing_id:null,created_at:'2026-12-26',reactions:{},...overrides});
function reset(){
  for(const name of [...Object.keys(env),'SOLDKICKS_COMMUNITY_PHASE12','SOLDKICKS_COMMUNITY_PHASE12_ROOMS',
    'SOLDKICKS_COMMUNITY_PHASE12_DMS','SOLDKICKS_COMMUNITY_PHASE12_BUYER_SELLER',
    'SOLDKICKS_COMMUNITY_PHASE12_SEARCH','SOLDKICKS_COMMUNITY_PHASE12_PINS','SOLDKICKS_COMMUNITY_PHASE12_MUTE',
    'SOLDKICKS_COMMUNITY_ADMIN_ID','SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID','SOLDKICKS_COMMUNITY_PRODUCTION',
    'SUPABASE_SERVICE_ROLE_KEY','NEXT_PUBLIC_APP_URL'])delete process.env[name];
  Object.assign(process.env,env);
  Object.assign(state,{user:signed,rpc:[],messages:[row()],
    threads:[{thread_id:threadId,other_id:other,other_username:'seller_one',listing_id:listingId,
      last_body:'still available?',last_message_at:'2026-12-26T00:00:00Z',unread_count:2,blocked:false}],
    dmMessages:[{id:11,body:'hello',author_id:other,username:'seller_one',created_at:'2026-12-26'}],
    pins:[{id:9,body:'pair',author_id:sender,username:'member',room:'jordan',created_at:'2026-12-26',listing_id:null}],
    mutes:{rooms:['nike','secret'],authors:[{id:other,username:'seller_one'},{id:42,username:'bad'}]},
    search:[{id:9,body:'dunk low',author_id:sender,username:'member',room:'jordan',created_at:'2026-12-26'}]});
}
function enableRooms(){
  process.env.SOLDKICKS_COMMUNITY_PHASE12='enabled';
  process.env.SOLDKICKS_COMMUNITY_PHASE12_ROOMS='enabled';
}
const phase12Env={directMessages:'SOLDKICKS_COMMUNITY_PHASE12_DMS',
  buyerSellerThreads:'SOLDKICKS_COMMUNITY_PHASE12_BUYER_SELLER',
  search:'SOLDKICKS_COMMUNITY_PHASE12_SEARCH',pins:'SOLDKICKS_COMMUNITY_PHASE12_PINS',
  mute:'SOLDKICKS_COMMUNITY_PHASE12_MUTE'};
function enablePhase12(...features){
  process.env.SOLDKICKS_COMMUNITY_PHASE12='enabled';
  for(const feature of features)process.env[phase12Env[feature]]='enabled';
}

test('contract: room defaults to lounge and unknown rooms are rejected',()=>{
  assert.deepEqual(communityRoomQuery.parse({}),{room:'lounge',limit:25});
  assert.equal(communityRoomQuery.parse({room:'legit-check',before:'7',limit:'10'}).room,'legit-check');
  assert.throws(()=>communityRoomQuery.parse({room:'secret'}));
  assert.throws(()=>communityRoomQuery.parse({room:''}));
  assert.equal(communityAction.parse({action:'send',body:'hi'}).room,'lounge');
  assert.throws(()=>communityAction.parse({action:'send',body:'hi',room:'secret'}));
  // Double gate: master and per-feature switches must both be exactly on.
  assert.equal(communityPhase12FeatureEnabled('rooms',{}),false);
  assert.equal(communityPhase12FeatureEnabled('rooms',{SOLDKICKS_COMMUNITY_PHASE12:'enabled'}),false);
  assert.equal(communityPhase12FeatureEnabled('rooms',{SOLDKICKS_COMMUNITY_PHASE12_ROOMS:'enabled'}),false);
  assert.equal(communityPhase12FeatureEnabled('rooms',
    {SOLDKICKS_COMMUNITY_PHASE12:'enabled',SOLDKICKS_COMMUNITY_PHASE12_ROOMS:'true'}),false);
  assert.equal(communityPhase12FeatureEnabled('rooms',
    {SOLDKICKS_COMMUNITY_PHASE12:'enabled',SOLDKICKS_COMMUNITY_PHASE12_ROOMS:'enabled'}),true);
});

test('flag off: GET keeps legacy RPC, arguments, and response shape for any valid room',async()=>{
  reset();
  for(const path of ['/api/community','/api/community?room=jordan','/api/community?room=lounge&before=7&limit=10']){
    state.rpc=[];
    const response=await GET(get(path));
    assert.equal(response.status,200);
    const payload=await response.json();
    assert.equal('room' in payload.messages[0],false);
    assert.deepEqual(state.rpc.filter(r=>r.name.includes('messages')),
      [{name:'community_messages',args:path.includes('before')?{p_before:7,p_limit:10}:{p_before:null,p_limit:25}}]);
  }
});

test('flag off: send keeps the legacy community_act call, room or not',async()=>{
  reset();
  assert.equal((await POST(post({action:'send',body:'hello'}))).status,200);
  assert.equal((await POST(post({action:'send',body:'hello jordan',room:'jordan',replyTo:'7'}))).status,200);
  assert.deepEqual(state.rpc,[
    {name:'community_act',args:{p_action:'send',p_body:'hello',p_message:undefined,p_listing:undefined}},
    {name:'community_act',args:{p_action:'send',p_body:'hello jordan',p_message:7,p_listing:undefined}},
  ]);
});

test('invalid room is a 400 before any RPC, flag off or on',async()=>{
  for(const enable of [false,true]){
    reset();if(enable)enableRooms();
    assert.equal((await GET(get('/api/community?room=secret'))).status,400);
    assert.equal((await GET(get('/api/community?room='))).status,400);
    assert.equal((await POST(post({action:'send',body:'hi',room:'secret'}))).status,400);
    assert.deepEqual(state.rpc,[]);
  }
});

test('flag on: GET uses community_room_messages with room args and stamps room on messages',async()=>{
  reset();enableRooms();
  // Default room is lounge; a row without a room field also reads as lounge.
  let response=await GET(get());
  assert.equal(response.status,200);
  assert.equal((await response.json()).messages[0].room,'lounge');
  assert.deepEqual(state.rpc.filter(r=>r.name.includes('messages')),
    [{name:'community_room_messages',args:{p_room:'lounge',p_before:null,p_limit:25}}]);

  state.rpc=[];state.messages=[row({room:'jordan'})];
  response=await GET(get('/api/community?room=jordan&before=7&limit=10'));
  assert.equal(response.status,200);
  assert.equal((await response.json()).messages[0].room,'jordan');
  assert.deepEqual(state.rpc.filter(r=>r.name.includes('messages')),
    [{name:'community_room_messages',args:{p_room:'jordan',p_before:7,p_limit:10}}]);
});

test('flag on: send uses community_send_room_message; other actions stay on community_act',async()=>{
  reset();enableRooms();
  assert.equal((await POST(post({action:'send',body:'legit?',room:'legit-check',replyTo:'7'}))).status,200);
  assert.equal((await POST(post({action:'send',body:'hello lounge'}))).status,200);
  assert.equal((await POST(post({action:'react',messageId:'7',emoji:'👟',active:true}))).status,200);
  assert.deepEqual(state.rpc,[
    {name:'community_send_room_message',args:{p_room:'legit-check',p_body:'legit?',p_reply_to:7,p_listing:undefined}},
    {name:'community_send_room_message',args:{p_room:'lounge',p_body:'hello lounge',p_reply_to:undefined,p_listing:undefined}},
    {name:'community_act',args:{p_action:'react',p_message:7,p_emoji:'👟',p_active:true}},
  ]);
});

test('half-enabled gate (master or feature only) keeps legacy RPCs',async()=>{
  for(const name of ['SOLDKICKS_COMMUNITY_PHASE12','SOLDKICKS_COMMUNITY_PHASE12_ROOMS']){
    reset();process.env[name]='enabled';
    assert.equal((await GET(get('/api/community?room=nike'))).status,200);
    assert.equal((await POST(post({action:'send',body:'hi',room:'nike'}))).status,200);
    assert.deepEqual(state.rpc.map(r=>r.name),['community_messages','my_marketplace_profile','community_act']);
  }
});

test('RPC names and argument names match the Phase 12 release candidate',()=>{
  const sql=readFileSync(new URL('../supabase/release-candidates/soldkicks-phase12-community-live.sql',import.meta.url),'utf8');
  assert.match(sql,/function public\.community_room_messages\(\s*p_room text default 'lounge', p_before bigint default null, p_limit integer/);
  assert.match(sql,/function public\.community_send_room_message\(\s*p_room text default 'lounge', p_body text default null,\s*p_reply_to bigint default null, p_listing uuid/);
});

test('photo route validates room and refuses non-lounge photos only when rooms are on',()=>{
  // No room-aware photo RPC exists yet, so the route must not invent a
  // p_room argument; it refuses instead of misfiling into Lounge.
  const source=readFileSync(new URL('../src/app/api/community/photos/route.ts',import.meta.url),'utf8');
  assert.match(source,/room:communityRoom\.default\(DEFAULT_COMMUNITY_ROOM\)/);
  assert.match(source,/data\.room!==DEFAULT_COMMUNITY_ROOM&&communityPhase12FeatureEnabled\('rooms'\)/);
  assert.match(source,/Photo sharing is not available in this room yet\.',409/);
  assert.doesNotMatch(source,/p_room/);
  assert.match(source,/community_send_photo',\{p_actor:user\.id,p_body:data\.body,p_reply:data\.replyTo\?\?null,p_photo:normalized\}/);
});

// --- Phase 12 route contract: phase12 field, gated views/actions, search ---

test('phase12 field is omitted when all gates are off (rooms included) and exact when on',async()=>{
  reset();
  let payload=await (await GET(get())).json();
  assert.equal('phase12' in payload,false);
  reset();enableRooms();
  payload=await (await GET(get())).json();
  assert.equal('phase12' in payload,false);
  reset();enablePhase12('pins','search');
  payload=await (await GET(get())).json();
  assert.deepEqual(payload.phase12,{directMessages:false,pins:true,mute:false,search:true});
  // Buyer-seller alone still reports directMessages so the inbox UI shows.
  reset();enablePhase12('buyerSellerThreads');
  payload=await (await GET(get())).json();
  assert.deepEqual(payload.phase12,{directMessages:true,pins:false,mute:false,search:false});
  // Master switch alone enables nothing.
  reset();process.env.SOLDKICKS_COMMUNITY_PHASE12='enabled';
  payload=await (await GET(get())).json();
  assert.equal('phase12' in payload,false);
});

test('gated GET views are 404 with no RPC when their gate is off; unknown view is 400',async()=>{
  reset();
  for(const path of ['/api/community?view=dms','/api/community?view=dm&threadId='+threadId,
    '/api/community?view=pins&room=jordan','/api/community?view=mutes']){
    assert.equal((await GET(get(path))).status,404,path);
  }
  assert.equal((await GET(get('/api/community?view=secret'))).status,400);
  assert.deepEqual(state.rpc,[]);
  // Search gate off keeps the legacy meaning of q: ignored, normal feed.
  const response=await GET(get('/api/community?room=jordan&q=dunk&limit=10'));
  assert.equal(response.status,200);
  assert.deepEqual(state.rpc.filter(r=>r.name.includes('messages')||r.name.includes('search')),
    [{name:'community_messages',args:{p_before:null,p_limit:10}}]);
});

test('gate on: GET views map RPC rows to the client normalizer shapes',async()=>{
  reset();enablePhase12('directMessages','pins','mute');
  let payload=await (await GET(get('/api/community?view=dms&limit=10'))).json();
  assert.deepEqual(payload,{threads:[{id:threadId,other:{id:other,username:'seller_one'},
    listingId,lastBody:'still available?',lastMessageAt:'2026-12-26T00:00:00Z',
    unreadCount:2,blocked:false}]});
  payload=await (await GET(get('/api/community?view=dm&threadId='+threadId+'&before=20&limit=5'))).json();
  assert.deepEqual(payload,{messages:[{id:'11',body:'hello',createdAt:'2026-12-26',room:'lounge',
    pinned:false,author:{id:other,username:'seller_one'}}]});
  payload=await (await GET(get('/api/community?view=pins&room=jordan'))).json();
  assert.deepEqual(payload,{messages:[{id:'9',body:'pair',createdAt:'2026-12-26',room:'jordan',
    pinned:true,author:{id:sender,username:'member'}}]});
  // Invalid rooms/authors from the RPC are dropped, never passed through.
  payload=await (await GET(get('/api/community?view=mutes'))).json();
  assert.deepEqual(payload,{rooms:['nike'],authors:[{id:other,username:'seller_one'}]});
  assert.deepEqual(state.rpc,[
    {name:'community_dm_inbox',args:{p_limit:10}},
    {name:'community_dm_messages',args:{p_thread:threadId,p_before:20,p_limit:5}},
    {name:'community_room_pins',args:{p_room:'jordan',p_limit:25}},
    {name:'community_mutes',args:undefined},
  ]);
  assert.equal((await GET(get('/api/community?view=dm&threadId=not-a-uuid'))).status,400);
  assert.equal((await GET(get('/api/community?view=dm'))).status,400);
  assert.equal((await GET(get('/api/community?view=pins&room=secret'))).status,400);
});

test('gate on: search uses community_search_messages with room, query, and limit',async()=>{
  reset();enablePhase12('search');
  const response=await GET(get('/api/community?room=jordan&q=dunk+low&limit=10'));
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{messages:[{id:'9',body:'dunk low',createdAt:'2026-12-26',
    room:'jordan',pinned:false,author:{id:sender,username:'member'}}]});
  assert.deepEqual(state.rpc,[{name:'community_search_messages',
    args:{p_room:'jordan',p_query:'dunk low',p_limit:10}}]);
  // Over-long queries are rejected by the contract before any RPC.
  state.rpc=[];
  assert.equal((await GET(get('/api/community?room=jordan&q='+ 'x'.repeat(81)))).status,400);
  assert.deepEqual(state.rpc,[]);
});

test('gated POST actions are 404 with no RPC when off, never the block branch',async()=>{
  reset();
  for(const body of [
    {action:'dm-open',userId:other},
    {action:'dm-open',userId:other,listingId},
    {action:'dm-send',threadId,body:'hello'},
    {action:'dm-read',threadId,messageId:'11'},
    {action:'pin',messageId:'9',active:true},
    {action:'mute-room',room:'nike',active:true},
    {action:'mute-author',userId:other,active:true},
  ])assert.equal((await POST(post(body))).status,404,body.action);
  assert.deepEqual(state.rpc,[]);
  // Unknown actions stay a 400 and also never reach community_act.
  assert.equal((await POST(post({action:'presence',contextType:'community-room',contextId:'lounge'}))).status,400);
  assert.deepEqual(state.rpc,[]);
});

test('gate on: POST actions call their RPCs with contract arguments',async()=>{
  reset();enablePhase12('directMessages','buyerSellerThreads','pins','mute');
  let payload=await (await POST(post({action:'dm-open',userId:other}))).json();
  assert.deepEqual(payload,{ok:true,threadId});
  payload=await (await POST(post({action:'dm-open',userId:other,listingId}))).json();
  assert.deepEqual(payload,{ok:true,threadId});
  payload=await (await POST(post({action:'dm-send',threadId,body:'  hello there  '}))).json();
  assert.deepEqual(payload,{ok:true,messageId:'42'});
  assert.equal((await POST(post({action:'dm-read',threadId,messageId:'11'}))).status,200);
  assert.equal((await POST(post({action:'pin',messageId:'9',active:false}))).status,200);
  assert.equal((await POST(post({action:'mute-room',room:'nike',active:true}))).status,200);
  assert.equal((await POST(post({action:'mute-author',userId:other,active:false}))).status,200);
  assert.deepEqual(state.rpc,[
    {name:'community_dm_open',args:{p_other:other,p_listing:null}},
    {name:'community_dm_open',args:{p_other:other,p_listing:listingId}},
    {name:'community_dm_send',args:{p_thread:threadId,p_body:'hello there'}},
    {name:'community_dm_mark_read',args:{p_thread:threadId,p_message:11}},
    {name:'community_room_pin',args:{p_message:9,p_active:false}},
    {name:'community_mute_room',args:{p_room:'nike',p_active:true}},
    {name:'community_mute_author',args:{p_target:other,p_active:false}},
  ]);
});

test('dm-open listing threads need the buyer-seller gate, general DMs the DM gate',async()=>{
  reset();enablePhase12('directMessages');
  assert.equal((await POST(post({action:'dm-open',userId:other,listingId}))).status,404);
  assert.equal((await POST(post({action:'dm-open',userId:other}))).status,200);
  reset();enablePhase12('buyerSellerThreads');
  assert.equal((await POST(post({action:'dm-open',userId:other}))).status,404);
  assert.equal((await POST(post({action:'dm-open',userId:other,listingId}))).status,200);
  // Send/read accept either gate; the RPC enforces the thread context.
  assert.equal((await POST(post({action:'dm-send',threadId,body:'hi'}))).status,200);
  assert.equal((await POST(post({action:'dm-read',threadId}))).status,200);
});

test('dm-send refuses payment and contact data before any RPC; strict schemas reject extras',async()=>{
  reset();enablePhase12('directMessages','pins','mute');
  for(const body of ['card 4242 4242 4242 4242','pay me at member@example.com','see https://example.com']){
    assert.equal((await POST(post({action:'dm-send',threadId,body}))).status,400,body);
  }
  assert.equal((await POST(post({action:'dm-send',threadId,body:'hi',amount:5}))).status,400);
  assert.equal((await POST(post({action:'pin',messageId:'9',active:true,room:'jordan'}))).status,400);
  assert.equal((await POST(post({action:'mute-room',room:'secret',active:true}))).status,400);
  assert.deepEqual(state.rpc,[]);
});

test('list RPCs exist in the release candidate with gates, allowed, and blocked filtering',()=>{
  const sql=readFileSync(new URL('../supabase/release-candidates/soldkicks-phase12-community-live.sql',import.meta.url),'utf8');
  assert.match(sql,/function public\.community_dm_inbox\(p_limit integer default 50\)/);
  assert.match(sql,/function public\.community_room_pins\(\s*p_room text default 'lounge', p_limit integer default 25\)/);
  assert.match(sql,/function public\.community_mutes\(\)/);
  for(const signature of ['public.community_dm_inbox(integer)','public.community_room_pins(text,integer)','public.community_mutes()']){
    // Revoked from public/anon and granted to authenticated, like the rest.
    assert.equal(sql.split('  '+signature+',').length-1,2,signature);
  }
  const inbox=sql.slice(sql.indexOf('function public.community_dm_inbox'));
  assert.match(inbox,/soldkicks_community_private\.allowed\(\(select auth\.uid\(\)\), false\)/);
  assert.match(inbox,/community_blocked\(\(select auth\.uid\(\)\), other\.id\)/);
  assert.match(inbox,/then '' else coalesce\(last\.body, ''\) end/);
  const pins=sql.slice(sql.indexOf('function public.community_room_pins'),
    sql.indexOf('function public.community_mute_room'));
  assert.match(pins,/enabled\('pins'\)/);
  assert.match(pins,/community_blocked\(\(select auth\.uid\(\)\), m\.author_id\)/);
  assert.match(pins,/author_mutes am/);
  const mutes=sql.slice(sql.indexOf('function public.community_mutes'),
    sql.indexOf('function public.community_search_messages'));
  assert.match(mutes,/enabled\('mute'\)/);
  assert.match(mutes,/jsonb_build_object\('rooms', '\[\]'::jsonb, 'authors', '\[\]'::jsonb\)/);
});
