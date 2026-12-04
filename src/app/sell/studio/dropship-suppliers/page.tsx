import {redirect} from 'next/navigation';
import SellerDrawer from '@/components/SellerDrawer';
import SupplierHub from '@/components/SupplierHub';
import {viewer} from '@/lib/server';

export const metadata={title:'Dropship Suppliers',robots:{index:false,follow:false}};

export default async function Page(){
  const user=await viewer();
  if(!user)redirect('/login');
  return <div className="space-y-4">
    <SellerDrawer sellerId={user.id} active="/sell/studio/dropship-suppliers"/>
    <SupplierHub scope="seller"/>
  </div>;
}
