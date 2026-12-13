import Link from 'next/link';
import {redirect} from 'next/navigation';
import SellerDrawer from '@/components/SellerDrawer';
import SupplierHub from '@/components/SupplierHub';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import {sellerDashboardAccess} from '@/lib/seller-dashboard-access';
import {db,viewer} from '@/lib/server';

export const metadata={title:'Dropship Suppliers',robots:{index:false,follow:false}};

export default async function Page(){
  const user=await viewer();
  if(!user)redirect('/login');
  if(buyerDashboardPreview()&&await sellerDashboardAccess(await db(),user.id,false)!=='verified')redirect('/profile?view=seller');
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      <SellerDrawer sellerId={user.id} active="/sell/studio/dropship-suppliers"/>
      <Link href="/sell/studio" className="button inline-flex min-h-11 items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400">
        Back to Seller Studio
      </Link>
    </div>
    <SupplierHub scope="seller"/>
  </div>;
}
