import 'server-only';
import {admin,RequestError} from '@/lib/server';

type FlagRow={user_id:string;account_banned_at:string|null;live_suspended_at:string|null;
  account_banned_until:string|null;live_suspended_until:string|null};
type ChatMuteRow={user_id:string;room_id:string};
const size=20;
const fallback={muted:false,banned:false,liveSuspended:false};
const offset=(cursor?:string)=>Number(cursor??'0');
const byNext=(start:number,length:number)=>length>size?String(start+size):null;
const safeImage=(value:unknown)=>{
  if(typeof value!=='string'||value.length>2048)return null;
  try{return new URL(value).protocol==='https:'?value:null;}catch{return null;}
};
const labelLike=(s:string)=>s.replaceAll(/[\s%_,()"'\\.*]+/g,' ').trim().replaceAll(/\s+/g,'%');

export async function adminModerationFlags(ids:string[],roomId?:string){
  const people=[...new Set(ids)];
  if(!people.length)return new Map<string,typeof fallback>();
  const client=admin();
  const [flags,mutes]=await Promise.all([
    client.from('marketplace_account_moderation').select('user_id,account_banned_at,live_suspended_at,account_banned_until,live_suspended_until').in('user_id',people).returns<FlagRow[]>(),
    roomId?client.from('marketplace_live_chat_mutes').select('user_id,room_id').eq('room_id',roomId).in('user_id',people).returns<ChatMuteRow[]>():null,
  ]);
  if(flags.error||mutes?.error)throw flags.error??mutes?.error;
  const flagMap=new Map(flags.data?.map(x=>[x.user_id,x]));
  const muted=new Set(mutes?.data?.map(x=>x.user_id));
  const active=(started?:string|null,until?:string|null)=>Boolean(started&&(!until||Date.parse(until)>Date.now()));
  return new Map(people.map(id=>{
    const user=flagMap.get(id);
    return [id,{muted:muted.has(id),banned:active(user?.account_banned_at,user?.account_banned_until),liveSuspended:active(user?.live_suspended_at,user?.live_suspended_until)}];
  }));
}

export async function adminModerationRoomPage(cursor?:string){
  const start=offset(cursor);
  const client=admin();
  const {data,error}=await client.from('live_streams')
    .select('id,title,seller_id,created_at,status,moderation_ended_at,moderation_stream_ended_at,host:marketplace_profiles!live_streams_seller_id_fkey(username)')
    .or('status.eq.live,and(moderation_ended_at.not.is.null,moderation_stream_ended_at.is.null)').order('created_at',{ascending:false}).order('id',{ascending:false})
    .range(start,start+size).returns<{id:string;title:string;seller_id:string;created_at:string;status:string;moderation_ended_at:string|null;moderation_stream_ended_at:string|null;host:{username:string}|null}[]>();
  if(error)throw error;
  const rows=(data??[]);
  const hosts=rows.slice(0,size);
  const [flags,muteRows]=await Promise.all([adminModerationFlags(hosts.map(x=>x.seller_id)),
    hosts.length?client.from('marketplace_live_chat_mutes').select('room_id,user_id').in('room_id',hosts.map(x=>x.id)).in('user_id',hosts.map(x=>x.seller_id)).returns<ChatMuteRow[]>():null]);
  if(muteRows?.error)throw muteRows.error;
  const muted=new Set(muteRows?.data?.map(x=>x.room_id+':'+x.user_id));
  return {
    items:hosts.map(room=>({id:room.id,title:room.title,hostId:room.seller_id,hostHandle:room.host?.username??'seller',startedAt:room.created_at,
      status:room.moderation_ended_at&&!room.moderation_stream_ended_at?'ending':room.status,...(flags.get(room.seller_id)??fallback),muted:muted.has(room.id+':'+room.seller_id)})),
    next:byNext(start,rows.length),
  };
}

export async function adminModerationChatPage(roomId:string,cursor?:string){
  const start=offset(cursor);
  const client=admin();
  const room=await client.from('live_streams').select('id').eq('id',roomId).maybeSingle();
  if(room.error)throw room.error;
  if(!room.data)throw new RequestError('Live room unavailable.',404);
  const {data,error}=await client.from('live_chat').select('id::text,author_id,body,created_at,author:marketplace_profiles(username)')
    .eq('stream_id',roomId).order('id',{ascending:false}).range(start,start+size)
    .returns<{id:string;author_id:string;body:string;created_at:string;author:{username:string}|null}[]>();
  if(error)throw error;
  const rows=(data??[]);
  const flags=await adminModerationFlags(rows.slice(0,size).map(x=>x.author_id),roomId);
  return {items:rows.slice(0,size).map(row=>({id:row.id,authorId:row.author_id,authorHandle:row.author?.username??'viewer',body:row.body,createdAt:row.created_at,...(flags.get(row.author_id)??fallback)})),next:byNext(start,rows.length)};
}

export async function adminModerationListingsPage(query:string|undefined,cursor?:string){
  const start=offset(cursor);
  const list=admin().from('sneaker_listings').select('id,seller_id,brand,model_name,photo_urls,status,listing_type,is_official,seller:marketplace_profiles!sneaker_listings_seller_id_fkey(username)')
    .is('moderated_at',null)
    .order('created_at',{ascending:false}).order('id',{ascending:false});
  const words=query?labelLike(query):'';
  if(words)list.or('brand.ilike.%'+words+'%,model_name.ilike.%'+words+'%');
  const {data,error}=await list.range(start,start+size).returns<{id:string;seller_id:string;brand:string;model_name:string;photo_urls:string[];status:string;listing_type:string;is_official:boolean;seller:{username:string}|null}[]>();
  if(error)throw error;
  const rows=(data??[]);
  return {items:rows.slice(0,size).map(row=>({
    id:row.id,title:row.brand+' '+row.model_name,sellerHandle:row.seller?.username??null,
    href:(row.is_official?'/marketplace':'/sellers/'+row.seller_id)+'?listing='+row.id,
    photo:safeImage(row.photo_urls[0]),status:row.status,listingType:row.listing_type,
  })),next:byNext(start,rows.length)};
}
