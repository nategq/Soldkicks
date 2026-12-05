import {listingVariantsPreview} from '@/lib/listing-variant-rollout';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import SellerDrawer from '@/components/SellerDrawer';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {admin,syncSeller,viewer} from '@/lib/server';
import ListingForm from './form';
import {z} from 'zod';
import type {SneakerDetails} from '@/lib/smartscan';

export default async function Post({searchParams}:PageProps<'/sell/post'>){
  if(!await viewer()) redirect('/login');
  const seller=await syncSeller();
  const parsed=z.uuid().safeParse((await searchParams).catalog);
  let initialMatch:SneakerDetails|undefined;
  if(seller.seller_verified&&parsed.success){
    const {data}=await admin().from('sneaker_catalog').select('brand,model,style_code,colorway,description')
      .eq('id',parsed.data).eq('review_status','approved').maybeSingle();
    if(data)initialMatch={brand:data.brand,model:data.model,styleCode:data.style_code,colorway:data.colorway,
      description:data.description,retailPrice:null};
  }
  return <section className="mx-auto max-w-2xl space-y-5"><div className="flex items-center gap-3">{(!buyerDashboardPreview()||seller.seller_verified)&&<SellerDrawer sellerId={seller.id} active="/sell?view=listings"/>}<h1>Post Sneakers</h1></div>
    {seller.seller_verified?<ListingForm sellerId={seller.id} initialMatch={initialMatch} variantsEnabled={listingVariantsPreview()}/>:<p className="panel">Complete <Link className="underline" href="/profile?view=seller">seller verification</Link> to list sneakers.</p>}
  </section>;
}
