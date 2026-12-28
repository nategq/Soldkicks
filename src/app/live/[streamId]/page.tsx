import {readLiveAuctionIdentityFence} from '@/lib/soldkicks-live-direct-auction-browser-scope.mjs';
import {isCanonicalPaidAuctionRoom} from '@/lib/soldkicks-live-direct-auction-browser-runtime';
import {isCanonicalMultiSellerPaidAuctionRoom} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';
import {selectLiveAuctionSurface} from '@/lib/soldkicks-multi-seller-live-panel-contract.mjs';
import {hasSoldKicksAdminAccess} from '../../../lib/soldkicks-admin-access.mjs';
import {notFound} from 'next/navigation';
import {configured,db,viewer} from '@/lib/server';
import type {Room} from '@/lib/market';
import LiveRoom from './room';
import AuctionRehearsalRoom from '@/components/AuctionRehearsalRoom';
import {isPrivateRehearsalRoom} from '@/lib/soldkicks-auction-rehearsal-room.mjs';
import {readAuctionPreviewScope} from '@/lib/soldkicks-direct-auction-preview-scope.mjs';
import {hostedPrivateAuctionRehearsalRole,hostedAuctionPreviewPanelAvailable} from '@/lib/soldkicks-direct-auction-preview-runtime';
import {canReadLiveAuctionVerification,isLiveAuctionVerificationRoom,liveAuctionVerificationRoomId,liveAuctionVerificationStudioPath} from '@/lib/soldkicks-live-auction-browser-verification.mjs';
import Link from 'next/link';
import MultiSellerAuctionPanel from './MultiSellerAuctionPanel';
import {communityPhase12FeatureEnabled} from '@/lib/community-contract';

export async function generateMetadata({params}:{params:Promise<{streamId:string}>}){
  const {streamId}=await params;
  return {title:'Live Sneaker Show',description:'Watch a live sneaker show and auction room on SoldKicks.',alternates:{canonical:'/live/'+encodeURIComponent(streamId)}};
}

export default async function RoomPage({params}:{params:Promise<{streamId:string}>}){
  const {streamId}=await params;
  if(isLiveAuctionVerificationRoom(streamId)){
    if(!canReadLiveAuctionVerification(await viewer()))notFound();
    return <section className="mx-auto max-w-3xl space-y-4">
      <Link href={liveAuctionVerificationStudioPath} className="button">Seller dashboard verification</Link>
      <h1>Live auction room verification</h1>
      <p>Read-only buyer view. Inspect the SetupIntent consent and card setup controls with checkout disabled.</p>
      <MultiSellerAuctionPanel roomId={liveAuctionVerificationRoomId} role="buyer" verification/>
    </section>;
  }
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
  const [pilot,multi]=await Promise.all([isCanonicalPaidAuctionRoom(streamId),isCanonicalMultiSellerPaidAuctionRoom(streamId)]);
  const preview=pilot===false&&multi===false&&await hostedAuctionPreviewPanelAvailable({id:streamId,seller_id},user);
  const surface=selectLiveAuctionSurface({pilot,multi,preview});
  const livePilot=surface==='pilot';
  const ownsRoom=livePilot?user?.id===readLiveAuctionIdentityFence()?.hostId&&Boolean(user?.email_confirmed_at)&&!user?.is_anonymous:user?.id===seller_id;
  const verifiedUser=Boolean(user?.id&&user?.email_confirmed_at&&!user?.is_anonymous);
  return <LiveRoom livePilot={livePilot} liveMultiSeller={surface==='multi'} verifiedAuctionUser={verifiedUser}
    liveMerch={process.env.SOLDKICKS_LIVE_ROOM_MERCH==='enabled'} auctionReadAvailable={surface!=='unavailable'} initial={initial} hostHandle={host?.username??null} userId={user?.id??null}
    ownsRoom={ownsRoom} moderator={moderator} liveModerationEnabled={communityPhase12FeatureEnabled('liveModeration')} directAuctionPanel={surface!=='legacy'}/>;
}
