import {readLiveAuctionIdentityFence} from '@/lib/soldkicks-live-direct-auction-browser-scope.mjs';
import {isCanonicalPaidAuctionRoom} from '@/lib/soldkicks-live-direct-auction-browser-runtime';
import {hasSoldKicksAdminAccess} from '../../../lib/soldkicks-admin-access.mjs';
import {notFound} from 'next/navigation';
import {configured,db,viewer} from '@/lib/server';
import type {Room} from '@/lib/market';
import LiveRoom from './room';
import AuctionRehearsalRoom from '@/components/AuctionRehearsalRoom';
import {isPrivateRehearsalRoom} from '@/lib/soldkicks-auction-rehearsal-room.mjs';
import {readAuctionPreviewScope} from '@/lib/soldkicks-direct-auction-preview-scope.mjs';
import {hostedPrivateAuctionRehearsalRole,hostedAuctionPreviewPanelAvailable} from '@/lib/soldkicks-direct-auction-preview-runtime';

export default async function RoomPage({params}:{params:Promise<{streamId:string}>}){
  const {streamId}=await params;
  if(isPrivateRehearsalRoom(streamId)){
    if(!readAuctionPreviewScope())notFound();
    const role=await hostedPrivateAuctionRehearsalRole(streamId,await viewer());
    if(!role)notFound();
    return <AuctionRehearsalRoom role={role}/>;
  }
  if(!configured() || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(streamId)) notFound();
  const {data:room,error}=await (await db()).from('live_streams')
    .select('id,title,status,pinned_listing_id,auction_promo,moderation_ended_at,moderation_stream_ended_at,seller_id,host:marketplace_profiles!live_streams_seller_id_fkey(username)')
    .eq('id',streamId).maybeSingle<Room&{seller_id:string;host:{username:string}|null;
      moderation_ended_at:string|null;moderation_stream_ended_at:string|null}>();
  if(error) throw error;
  if(!room) notFound();
  const user=await viewer();
  const {host,seller_id,...initial}=room;
  const pending=initial.moderation_ended_at!==null&&initial.moderation_stream_ended_at===null;
  const moderator=user&&hasSoldKicksAdminAccess(user)&&(initial.status==='live'||pending)
    ?{adminId:user.id,hostId:seller_id}:null;
  const canonical=await isCanonicalPaidAuctionRoom(streamId);
  const livePilot=canonical===true;
  const ownsRoom=livePilot?user?.id===readLiveAuctionIdentityFence()?.hostId&&Boolean(user?.email_confirmed_at)&&!user?.is_anonymous:user?.id===seller_id;
  return <LiveRoom livePilot={livePilot} auctionReadAvailable={canonical!==null} initial={initial} hostHandle={host?.username??null} userId={user?.id??null}
    ownsRoom={ownsRoom} moderator={moderator} directAuctionPanel={canonical!==false||await hostedAuctionPreviewPanelAvailable({id:streamId,seller_id},user)}/>;
}
