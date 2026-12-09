import {notFound} from 'next/navigation';
import {LiveRoomMerchHost,LiveRoomMerchViewer} from '@/components/LiveRoomMerch';
import {admin,viewer} from '@/lib/server';
import {readMultiSellerSandboxGeneratedOrigin} from '@/lib/soldkicks-multi-seller-auction-sandbox-origin.mjs';

export const dynamic='force-dynamic';
export const metadata={title:'Sandbox live room merchandising verification',robots:{index:false,follow:false}};
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export default async function MerchVerification({params}:{params:Promise<{roomId:string}>}){
  const {roomId}=await params;
  const origin=readMultiSellerSandboxGeneratedOrigin(process.env);
  if(!origin||process.env.SOLDKICKS_LIVE_ROOM_MERCH!=='enabled'||!uuid.test(roomId))notFound();
  const database=admin();
  const scope=await database.rpc('soldkicks_live_room_merch_sandbox_attest',{p_room:roomId,p_origin:origin});
  if(scope.error||scope.data!==true)notFound();
  const user=await viewer();
  const result=await database.rpc('soldkicks_live_room_merch_read',{p_room:roomId,p_host:user?.is_anonymous?null:user?.id??null});
  if(result.error||result.data?.presentationOnly!==true)notFound();
  const ownsRoom=Array.isArray(result.data.queueOptions);
  return <section aria-label="Sandbox room merchandising verification" className="space-y-4">
    <h1>Sandbox live room merchandising</h1>
    <p>Test room only. No video, auctions or checkout can start here.</p>
    {ownsRoom&&<LiveRoomMerchHost roomId={roomId}/>}
    <LiveRoomMerchViewer roomId={roomId} userId={user?.id??null} ownsRoom={ownsRoom}/>
  </section>;
}
