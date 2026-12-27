import {approvedMultiSellerCanHost} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';
import {readLiveAuctionBrowserScope} from '@/lib/soldkicks-live-direct-auction-browser-scope.mjs';
import {hostedAuctionPreviewPanelAvailable} from '@/lib/soldkicks-direct-auction-preview-runtime';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import SellerDrawer from '@/components/SellerDrawer';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {syncSeller,db,viewer} from '@/lib/server';
import {loadInventory} from '@/lib/studio-inventory';
import Studio from './studio';
import StorefrontLiveLayout from './StorefrontLiveLayout';
import {storefrontLivePosition} from '@/lib/storefront';
import {broadcastHostEntry,publicBroadcastEntryActive} from '@/lib/broadcast-host-entry.mjs';
import {resolveBroadcastSeller} from '@/lib/broadcast-host-server';
import {communityPhase12FeatureEnabled} from '@/lib/community-contract';

export const metadata={title:'Seller Studio'};

export default async function StudioPage(){
  const user=await viewer();
  if(!user)redirect('/login');
  // Pilot pinning decides host entry only while the public broadcast gate
  // is closed. Once it opens (or the emergency stop is pulled),
  // broadcastEligibility decides for every seller, pilot host included.
  const publicEntry=publicBroadcastEntryActive(process.env);
  if(!publicEntry&&user.email_confirmed_at&&!user.is_anonymous&&readLiveAuctionBrowserScope()?.hostId===user.id)
    redirect('/sell/studio/live-pilot');
  const seller=await syncSeller();
  let publicEligible=false;
  if(publicEntry){
    const entry=broadcastHostEntry(process.env,
      await resolveBroadcastSeller(user,seller).catch(()=>null));
    if(entry.mode==='public'&&!entry.eligibility.eligible){
      return <section className="space-y-5"><h1>Seller Studio</h1>
        <div className="panel space-y-2"><p>{entry.eligibility.reason}</p>
        <p className="muted">{entry.eligibility.nextStep}</p>
        <Link className="button min-h-11" href="/profile?view=seller">Seller setup</Link></div></section>;
    }
    publicEligible=entry.mode==='public';
  }
  const liveMultiSeller=!seller.seller_verified&&seller.id===user.id&&await approvedMultiSellerCanHost(user);
  if(!seller.seller_verified&&!liveMultiSeller&&!publicEligible)return <section className="space-y-5"><div className="flex flex-wrap items-center gap-3">{!buyerDashboardPreview()&&<SellerDrawer sellerId={seller.id} active="/sell/studio"/>}<h1>Seller Studio</h1>{!buyerDashboardPreview()&&<Link className="button" href="/sell/studio/dropship-suppliers">Dropship Suppliers</Link>}</div><p className="panel">Complete <Link href="/profile?view=seller" className="underline">seller verification</Link> to post sneakers and go live.</p></section>;
  const client=await db();
  const [items,room,recentEndedRoom]=await Promise.all([
    loadInventory(client,seller.id,true),
    client.from('live_streams').select('*').eq('seller_id',seller.id).neq('status','ended').maybeSingle(),
    liveMultiSeller?client.from('live_streams').select('id').eq('seller_id',seller.id).eq('status','ended')
      .is('moderation_ended_at',null).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle():null,
  ]);
  if(room.error)throw room.error;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <SellerDrawer sellerId={seller.id} active="/sell/studio"/>
      <nav aria-label="Seller Studio shortcuts" className="flex flex-wrap gap-2">
        <a className="button inline-flex min-h-11 items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400" href="#seller-studio-live-workspace">Live workspace</a>
        <Link className="button min-h-11" href="/sell/studio/shows">Schedule shows</Link>
        <Link className="button min-h-11" href="/sell/studio/dropship-suppliers">Dropship Suppliers</Link>
      </nav>
    </div>
    <StorefrontLiveLayout initial={storefrontLivePosition(seller.store_live_position)}/>
    <div id="seller-studio-live-workspace" tabIndex={-1} className="scroll-mt-24 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-orange-400">
      <Studio liveModerationEnabled={communityPhase12FeatureEnabled('liveModeration')} liveMerch={process.env.SOLDKICKS_LIVE_ROOM_MERCH==='enabled'} liveMultiSeller={liveMultiSeller} inventory={items} recentEndedRoomId={recentEndedRoom?.data?.id??null} sellerId={seller.id} initial={room.data} directAuctionPanel={room.data?await hostedAuctionPreviewPanelAvailable({id:room.data.id,seller_id:seller.id},user):false}/>
    </div>
  </div>;
}
