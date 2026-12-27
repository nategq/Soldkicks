import {z} from 'zod';
import {communityPhotoWriter} from '@/lib/community-photo';
import {RequestError} from '@/lib/server';
import {communityAction,communityDmAction,communityMuteAction,communityPhase12FeatureEnabled,communityPinAction,communityRoom,communityRoomQuery,communityTextAllowed,DEFAULT_COMMUNITY_ROOM} from '@/lib/community-contract';
import {communityAdminBadge,communityError,communityHandler,communityJson,communityViewerRole,currentCommunityListings} from '@/lib/community-server';

type ChatRow={id:number;body:string;author_id:string;username:string;role:'buyer'|'seller'|'admin';reply_to:number|null;listing_id:string|null;created_at:string;reactions:Record<string,{count:number;active:boolean}>;room?:string|null;pinned?:boolean};
type MessageRow={id:number;body:string;author_id:string;username:string;created_at:string;room?:string|null};
type ThreadRow={thread_id:string;other_id:string;other_username:string;listing_id:string|null;last_body:string;last_message_at:string|null;unread_count:number;blocked:boolean};

// Phase 12 gates as reported to the client (GET `phase12` field). Each is
// the master+feature double gate from community-contract.ts; directMessages
// covers both general DMs and listing-anchored buyer-seller threads, since
// the inbox shows both and the RPCs re-check the context-specific database
// flag. With every gate off the field is omitted entirely, so the legacy
// response shape is unchanged and the UI treats absent as off.
function phase12Gates(){
  return {
    directMessages:communityPhase12FeatureEnabled('directMessages')||communityPhase12FeatureEnabled('buyerSellerThreads'),
    pins:communityPhase12FeatureEnabled('pins'),
    mute:communityPhase12FeatureEnabled('mute'),
    search:communityPhase12FeatureEnabled('search'),
  };
}
function unavailable():never{throw new RequestError('Not found',404);}
function presentMessage(row:MessageRow,pinned=false){
  return {id:String(row.id),body:row.body,createdAt:row.created_at,
    room:communityRoom.safeParse(row.room).data??DEFAULT_COMMUNITY_ROOM,pinned,
    author:{id:row.author_id,username:row.username}};
}

export const GET=(request:Request)=>communityHandler(request,async(client,user)=>{
  const url=new URL(request.url);
  // Room is always validated (unknown rooms are a 400 via communityHandler's
  // ZodError handling, never silently filed into Lounge), but it only reaches
  // the database when the Phase 12 rooms gate is on. Flag off, the legacy
  // RPC, its arguments, and the response shape are byte-identical to before.
  const {room,q,before,limit}=communityRoomQuery.parse({
    room:url.searchParams.get('room')??undefined,
    q:url.searchParams.get('q')??undefined,
    before:url.searchParams.get('before')??undefined,
    limit:url.searchParams.get('limit')??undefined,
  });
  const gates=phase12Gates();
  const view=url.searchParams.get('view');
  if(view!==null){
    // Gated list views. Gate off is a 404 with no RPC call, never the legacy
    // feed reshaped; unknown views are a 400 before any RPC.
    if(view==='dms'){
      if(!gates.directMessages)unavailable();
      const {data,error}=await client.rpc('community_dm_inbox',{p_limit:limit});
      communityError(error);
      const rows:Array<ThreadRow>=Array.isArray(data)?data:[];
      return {threads:rows.map(row=>({id:row.thread_id,
        other:{id:row.other_id,username:row.other_username},
        listingId:row.listing_id??null,lastBody:row.last_body??'',
        lastMessageAt:row.last_message_at??null,
        unreadCount:Number(row.unread_count)||0,blocked:row.blocked===true}))};
    }
    if(view==='dm'){
      if(!gates.directMessages)unavailable();
      const threadId=z.uuid().parse(url.searchParams.get('threadId')??undefined);
      const {data,error}=await client.rpc('community_dm_messages',
        {p_thread:threadId,p_before:before??null,p_limit:limit});
      communityError(error);
      const rows:Array<MessageRow>=Array.isArray(data)?data:[];
      // DM rows carry no room; presentMessage defaults it to Lounge, which
      // the client normalizer accepts and ignores for threads.
      return {messages:rows.map(row=>presentMessage(row))};
    }
    if(view==='pins'){
      if(!gates.pins)unavailable();
      const {data,error}=await client.rpc('community_room_pins',{p_room:room,p_limit:limit});
      communityError(error);
      const rows:Array<MessageRow>=Array.isArray(data)?data:[];
      return {messages:rows.map(row=>presentMessage(row,true))};
    }
    if(view==='mutes'){
      if(!gates.mute)unavailable();
      const {data,error}=await client.rpc('community_mutes');
      communityError(error);
      const list=data&&typeof data==='object'?data:{};
      return {rooms:Array.isArray(list.rooms)?list.rooms.filter((entry:unknown)=>communityRoom.safeParse(entry).success):[],
        authors:Array.isArray(list.authors)?list.authors.flatMap((entry:{id?:unknown;username?:unknown})=>
          typeof entry?.id==='string'&&typeof entry?.username==='string'
            ?[{id:entry.id,username:entry.username}]:[]):[]};
    }
    throw new RequestError('Invalid request data.',400);
  }
  if(q!==undefined&&gates.search){
    // Server room search. With the search gate off, `q` keeps its legacy
    // meaning (ignored) and the normal feed below answers unchanged.
    const {data,error}=await client.rpc('community_search_messages',
      {p_room:room,p_query:q,p_limit:limit});
    communityError(error);
    const rows:Array<MessageRow>=Array.isArray(data)?data:[];
    return {messages:rows.map(row=>presentMessage(row))};
  }
  const roomsEnabled=communityPhase12FeatureEnabled('rooms');
  const [page,viewerRole]=await Promise.all([
    roomsEnabled
      ?client.rpc('community_room_messages',{p_room:room,p_before:before??null,p_limit:limit})
      :client.rpc('community_messages',{p_before:before??null,p_limit:limit}),
    communityViewerRole(client,user),
  ]);
  communityError(page.error);
  const rows:Array<ChatRow>=Array.isArray(page.data)?page.data:[];
  const photoEnabled=Boolean(communityPhotoWriter());
  const [listings,adminBadge,photos]=await Promise.all([
    currentCommunityListings(client,[...new Set(rows.flatMap(row=>row.listing_id?[row.listing_id]:[]))]),
    communityAdminBadge([...new Set(rows.map(row=>row.author_id))]),
    photoEnabled&&rows.length?client.rpc('community_visible_photo_ids',{p_ids:rows.map(row=>row.id)}):null,
  ]);
  const approvedPhotos=new Set(Array.isArray(photos?.data)?photos.data.map(String):[]);
  return {photoEnabled,viewerId:user.id,viewerRole,nextCursor:rows.length===limit?String(rows[rows.length-1].id):null,
    ...(Object.values(gates).some(Boolean)?{phase12:gates}:{}),
    messages:rows.map(row=>{
      const entries=Object.entries(row.reactions??{});
      return {id:String(row.id),body:row.body,createdAt:row.created_at,
        ...(roomsEnabled?{room:communityRoom.safeParse(row.room).data??DEFAULT_COMMUNITY_ROOM,
          pinned:row.pinned===true}:{}),
        author:{id:row.author_id,username:row.username,role:(row.author_id===adminBadge||row.author_id===user.id&&viewerRole==='admin')?'admin':row.role},
        replyTo:row.reply_to==null?null:String(row.reply_to),reactions:Object.fromEntries(entries.map(([emoji,info])=>[emoji,info.count])),
        hasPhoto:approvedPhotos.has(String(row.id)),myReactions:entries.filter(([,info])=>info.active).map(([emoji])=>emoji),listing:row.listing_id?listings.get(row.listing_id)??null:null};
    })};
});
export const POST=(request:Request)=>communityHandler(request,async(client)=>{
  const raw=await communityJson(request);
  const action=raw&&typeof raw==='object'&&!Array.isArray(raw)?(raw as {action?:unknown}).action:undefined;
  // Phase 12 gated actions are dispatched before communityAction so they can
  // never fall through to its block/unblock branch. Payloads are validated
  // against their strict contract schemas first (400), then the gate: gate
  // off is a 404 with no RPC call. The RPCs re-check the database flags.
  if(action==='dm-open'||action==='dm-send'||action==='dm-read'){
    const a=communityDmAction.parse(raw);
    if(a.action==='dm-open'){
      // Listing-anchored threads sit behind their own gate, general DMs
      // behind directMessages, matching community_dm_open.
      if(!communityPhase12FeatureEnabled(a.listingId?'buyerSellerThreads':'directMessages'))unavailable();
      const {data,error}=await client.rpc('community_dm_open',
        {p_other:a.userId,p_listing:a.listingId??null});
      communityError(error);
      return {ok:true,threadId:typeof data==='string'?data:null};
    }
    // Send/read cannot know the thread's context without a lookup, so either
    // DM gate opens the route and the RPC enforces the context-specific one.
    if(!phase12Gates().directMessages)unavailable();
    if(a.action==='dm-send'){
      if(!communityTextAllowed(a.body))
        throw new RequestError('Do not include links or private contact details. Payment stays inside SoldKicks checkout.',400);
      const {data,error}=await client.rpc('community_dm_send',{p_thread:a.threadId,p_body:a.body});
      communityError(error);
      return {ok:true,messageId:data==null?null:String(data)};
    }
    const {error}=await client.rpc('community_dm_mark_read',
      {p_thread:a.threadId,p_message:a.messageId??null});
    communityError(error);
    return {ok:true};
  }
  if(action==='pin'){
    const a=communityPinAction.parse(raw);
    if(!communityPhase12FeatureEnabled('pins'))unavailable();
    const {error}=await client.rpc('community_room_pin',{p_message:a.messageId,p_active:a.active});
    communityError(error);
    return {ok:true};
  }
  if(action==='mute-room'||action==='mute-author'){
    const a=communityMuteAction.parse(raw);
    if(!communityPhase12FeatureEnabled('mute'))unavailable();
    const {error}=a.action==='mute-room'
      ?await client.rpc('community_mute_room',{p_room:a.room,p_active:a.active})
      :await client.rpc('community_mute_author',{p_target:a.userId,p_active:a.active});
    communityError(error);
    return {ok:true};
  }
  const a=communityAction.parse(raw);
  if(a.action==='send'&&!a.body&&!a.listingId)throw new RequestError('Write a message or choose a listing.',400);
  if((a.action==='send'&&!communityTextAllowed(a.body))||(a.action==='report'&&!communityTextAllowed(a.reason)))
    throw new RequestError('Do not include links or private contact details. Use Share Listing for SoldKicks products.',400);
  if(a.action==='send'&&a.listingId&&!(await currentCommunityListings(client,[a.listingId])).has(a.listingId))
    throw new RequestError('That listing is no longer available to share.',409);
  // Send is the only room-scoped action. With the rooms gate on it goes to
  // the room-stamping wrapper (which reuses community_act server-side, so
  // rate limits and restriction checks stay identical); flag off, and for
  // every other action, the legacy community_act call is unchanged.
  if(a.action==='send'&&communityPhase12FeatureEnabled('rooms')){
    const {error}=await client.rpc('community_send_room_message',
      {p_room:a.room,p_body:a.body,p_reply_to:a.replyTo,p_listing:a.listingId});
    communityError(error);
    return {ok:true};
  }
  const args=a.action==='send'?{p_action:'send',p_body:a.body,p_message:a.replyTo,p_listing:a.listingId}:
    a.action==='react'?{p_action:'react',p_message:a.messageId,p_emoji:a.emoji,p_active:a.active}:
    a.action==='report'?{p_action:'report',p_message:a.messageId,p_body:a.reason}:
    {p_action:a.active?'block':'unblock',p_target:a.userId};
  const {error}=await client.rpc('community_act',args);
  communityError(error);
  return {ok:true};
});
