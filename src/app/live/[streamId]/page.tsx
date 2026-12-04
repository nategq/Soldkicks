import {notFound} from 'next/navigation';
import {configured,db,viewer} from '@/lib/server';
import type {Room} from '@/lib/market';
import LiveRoom from './room';

export default async function RoomPage({params}:{params:Promise<{streamId:string}>}){
  const {streamId}=await params;
  if(!configured() || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(streamId)) notFound();
  const {data:room,error}=await (await db()).from('live_streams')
    .select('id,title,status,pinned_listing_id,auction_promo,seller_id,host:marketplace_profiles!live_streams_seller_id_fkey(username)')
    .eq('id',streamId).maybeSingle<Room&{seller_id:string;host:{username:string}|null}>();
  if(error) throw error;
  if(!room) notFound();
  const user=await viewer();
  const {host,seller_id,...initial}=room;
  return <LiveRoom initial={initial} hostHandle={host?.username??null} userId={user?.id??null} ownsRoom={user?.id===seller_id}/>;
}
