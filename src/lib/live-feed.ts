import type {SupabaseClient} from '@supabase/supabase-js';
import type {Listing} from './market';

export const liveFeedPageSize=50;
export const marketplaceLivePreviewSize=6;
export const liveDirectoryPageSize=24;

const hostFields='id,title,created_at,host:marketplace_profiles!live_streams_seller_id_fkey(username)';
const roomFields=hostFields+',pinned:sneaker_listings!live_streams_pinned_listing_id_fkey(id,brand,model_name,photo_urls,size_system,us_size,footwear_sizing,footwear_category,product_category,apparel_size,price_cents,high_bid_cents)';

export type LiveFeedRoom={
  id:string;
  title:string;
  created_at:string;
  host:{username:string}|null;
  pinned?:Pick<Listing,'id'|'brand'|'model_name'|'photo_urls'|'size_system'|'us_size'|'footwear_sizing'|'footwear_category'|'product_category'|'apparel_size'|'price_cents'|'high_bid_cents'>|null;
};

export type LiveFeedProjection='room'|'host';
const fields=(projection:LiveFeedProjection)=>projection==='host'?hostFields:roomFields;

export type LiveFeedCursor=Pick<LiveFeedRoom,'id'|'created_at'>;
export type LiveFeedPage={rooms:LiveFeedRoom[];next:LiveFeedCursor|null};

export async function loadLiveFeed(client:SupabaseClient,after?:LiveFeedCursor|null,signal?:AbortSignal,pageSize=liveFeedPageSize,projection:LiveFeedProjection='room'):Promise<LiveFeedPage>{
  const query=client.from('live_streams').select(fields(projection))
    .eq('status','live').order('created_at',{ascending:false}).order('id',{ascending:false}).limit(pageSize+1);
  if(after) query.or('created_at.lt.'+after.created_at+',and(created_at.eq.'+after.created_at+',id.lt.'+after.id+')');
  if(signal) query.abortSignal(signal);
  const {data,error}=await query.returns<LiveFeedRoom[]>();
  if(error) throw error;
  const rooms=data.slice(0,pageSize);
  const last=rooms.at(-1);
  return {rooms,next:data.length>pageSize&&last?{id:last.id,created_at:last.created_at}:null};
}

export async function loadLiveFeedRoom(client:SupabaseClient,id:string,signal:AbortSignal,projection:LiveFeedProjection='room'){
  const {data,error}=await client.from('live_streams').select(fields(projection))
    .eq('status','live').eq('id',id).abortSignal(signal).maybeSingle<LiveFeedRoom>();
  if(error) throw error;
  return data;
}

export async function reloadLiveFeedRooms(client:SupabaseClient,ids:string[],signal:AbortSignal,projection:LiveFeedProjection='room'){
  const {data,error}=await client.from('live_streams').select(fields(projection))
    .eq('status','live').in('id',ids).abortSignal(signal).returns<LiveFeedRoom[]>();
  if(error) throw error;
  return data;
}

export async function loadSellerLiveRoom(client:SupabaseClient,sellerId:string,signal?:AbortSignal){
  const query=client.from('live_streams').select('id,title').eq('seller_id',sellerId).eq('status','live');
  if(signal) query.abortSignal(signal);
  const {data,error}=await query.maybeSingle();
  if(error) throw error;
  return data;
}
