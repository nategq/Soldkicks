import {winnerAuctionPreview,winnerRehearsalEntry} from '@/lib/seller-direct-auction-winner-charge.mjs';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import SellerDrawer from '@/components/SellerDrawer';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {syncSeller,db,viewer} from '@/lib/server';
import {loadInventory} from '@/lib/studio-inventory';
import Studio from './studio';
import StorefrontLiveLayout from './StorefrontLiveLayout';
import {storefrontLivePosition} from '@/lib/storefront';

export const metadata={title:'Seller Studio'};

export default async function StudioPage(){
  if(!await viewer())redirect('/login');
  const seller=await syncSeller('seller-studio');
  if(!seller.seller_verified)return <section className="space-y-5"><div className="flex flex-wrap items-center gap-3">{!buyerDashboardPreview()&&<SellerDrawer sellerId={seller.id} active="/sell/studio"/>}<h1>Seller Studio</h1>{!buyerDashboardPreview()&&<Link className="button" href="/sell/studio/dropship-suppliers">Dropship Suppliers</Link>}</div><p className="panel">Complete <Link href="/profile?view=seller" className="underline">seller verification</Link> to post sneakers and go live.</p></section>;
  const client=await db();
  const [items,room]=await Promise.all([
    loadInventory(client,seller.id,true),
    client.from('live_streams').select('*').eq('seller_id',seller.id).neq('status','ended').maybeSingle(),
  ]);
  if(room.error)throw room.error;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3"><SellerDrawer sellerId={seller.id} active="/sell/studio"/><h1>Seller Studio</h1><Link className="button" href="/sell/studio/dropship-suppliers">Dropship Suppliers</Link></div>
    <StorefrontLiveLayout initial={storefrontLivePosition(seller.store_live_position)}/>
    <Studio winnerEntrySandbox={winnerRehearsalEntry(process.env)} winnerAuctionSandbox={winnerAuctionPreview(process.env)} winnerOrdersSandbox={process.env.SOLDKICKS_WINNER_QA_ORDERS==='enabled'} inventory={items} sellerId={seller.id} initial={room.data}/>
  </div>;
}
