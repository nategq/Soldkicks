import type {SupabaseClient} from '@supabase/supabase-js';
import type {Listing} from './market';

export const spotlightSize=4;

const roomFields='id,title,created_at,host:marketplace_profiles!live_streams_seller_id_fkey(username),pinned:sneaker_listings!live_streams_pinned_listing_id_fkey(brand,model_name,photo_urls,size_system,us_size,price_cents,high_bid_cents)';

export type LiveFeedRoom={
  id:string;
  title:string;
  created_at:string;
  host:{username:string}|null;
  pinned:Pick<Listing,'brand'|'model_name'|'photo_urls'|'size_system'|'us_size'|'price_cents'|'high_bid_cents'>|null;
};

export async function loadLiveFeed(client:SupabaseClient,spotlight:boolean,signal?:AbortSignal){
  const pageSize=spotlight?spotlightSize:100;
  const rooms:LiveFeedRoom[]=[];
  let cursor:LiveFeedRoom|undefined;
  do {
    const query=client.from('live_streams').select(roomFields)
      .eq('status','live').order('created_at',{ascending:false}).order('id',{ascending:false}).limit(pageSize);
    if(cursor) query.or('created_at.lt.'+cursor.created_at+',and(created_at.eq.'+cursor.created_at+',id.lt.'+cursor.id+')');
    if(signal) query.abortSignal(signal);
    const {data,error}=await query.returns<LiveFeedRoom[]>();
    if(error) throw error;
    rooms.push(...data);
    cursor=!spotlight&&data.length===pageSize?data.at(-1):undefined;
  } while(cursor);
  return rooms;
}

export async function loadSellerLiveRoom(client:SupabaseClient,sellerId:string,signal?:AbortSignal){
  const query=client.from('live_streams').select('id,title').eq('seller_id',sellerId).eq('status','live');
  if(signal) query.abortSignal(signal);
  const {data,error}=await query.maybeSingle();
  if(error) throw error;
  return data;
}
