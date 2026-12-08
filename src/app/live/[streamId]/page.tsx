import {notFound} from 'next/navigation';
import {configured,db,viewer} from '@/lib/server';
import type {Room} from '@/lib/market';
import LiveRoom from './room';
import {winnerAuctionPreview} from '@/lib/seller-direct-auction-winner-charge.mjs';

export default async function RoomPage({params}:{params:Promise<{streamId:string}>}){
  const {streamId}=await params;
  if(!configured() || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(streamId)) notFound();
  const {data:room,error}=await (await db()).from('live_streams')
    .select('id,title,status,pinned_listing_id,auction_promo,moderation_ended_at,moderation_stream_ended_at,seller_id,host:marketplace_profiles!live_streams_seller_id_fkey(username)')
    .eq('id',streamId).maybeSingle<Room&{seller_id:string;host:{username:string}|null;
      moderation_ended_at:string|null;moderation_stream_ended_at:string|null}>();
  if(error) throw error;
  if(!room) notFound();
  const user=await viewer();
  const {host,seller_id,...initial}=room;
  const allowed=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const pending=initial.moderation_ended_at!==null&&initial.moderation_stream_ended_at===null;
  const moderator=allowed&&user?.email_confirmed_at&&user.email?.toLowerCase()===allowed&&(initial.status==='live'||pending)
    ?{adminId:user.id,hostId:seller_id}:null;
  return <LiveRoom initial={initial} hostHandle={host?.username??null} userId={user?.id??null}
    winnerAuctionSandbox={winnerAuctionPreview(process.env)} winnerOrdersSandbox={process.env.SOLDKICKS_WINNER_QA_ORDERS==='enabled'} ownsRoom={user?.id===seller_id} moderator={moderator}/>;
}
