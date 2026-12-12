import OrdinarySandboxWorkspace from '@/app/sell/ordinary-sandbox/Workspace';
import {canShowOrdinarySandboxSetup,ordinarySandboxSetupPath,isOrdinarySandboxWorkspaceActor} from '@/lib/ordinary-seller-sandbox-entry';
import {approvedMultiSellerCanHost} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';
import {approvedPilotCanQueue,approvedHostCanQueueForPilot} from '@/lib/soldkicks-live-direct-auction-browser-runtime';
import {footwearLibraryEnabled,footwearLibraryPath} from '@/lib/footwear-library-rollout';
import {listingVariantsPreview} from '@/lib/listing-variant-rollout';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import SellerDrawer from '@/components/SellerDrawer';
import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {admin,db,syncSeller,viewer} from '@/lib/server';
import ListingForm from './form';
import {z} from 'zod';
import type {SneakerDetails} from '@/lib/smartscan';
import {findPublicDrop} from '@/lib/dropwatch-public';
import {listingMatchFromRelease} from '@/lib/dropwatch-release-actions';

export default async function Post({searchParams}:PageProps<'/sell/post'>){
  const user=await viewer();
  if(!user)redirect('/login');
  if(await isOrdinarySandboxWorkspaceActor(user))return <OrdinarySandboxWorkspace user={user} view="post"/>;
  if(canShowOrdinarySandboxSetup(user))return <section className="mx-auto max-w-2xl space-y-4">
    <h1>Post Sneakers</h1>
    <div className="panel space-y-2">
      <p>Fixed-price Sandbox setup does not publish listings. Finish the separate test setup or check your item without publishing.</p>
      <div className="flex flex-wrap gap-2">
        <Link className="button primary min-h-11" href={ordinarySandboxSetupPath}>Open fixed-price seller setup in Sandbox</Link>
        <Link className="button min-h-11" href="/seller-tools">Try Listing Check</Link>
      </div>
    </div>
  </section>;
  const seller=await syncSeller();
  const params=await searchParams;
  const pilotDelegated=params.pilot==='1';
  if(pilotDelegated&&!await approvedHostCanQueueForPilot(user))notFound();
  const pilotQueueOnly=pilotDelegated||!seller.seller_verified&&await approvedPilotCanQueue(user);
  const independentQueueOnly=!pilotQueueOnly&&!seller.seller_verified&&seller.id===user.id&&await approvedMultiSellerCanHost(user);
  const parsed=z.uuid().safeParse(params.catalog);
  const releaseId=z.uuid().safeParse(params.release);
  let initialMatch:SneakerDetails|undefined;
  if(seller.seller_verified&&parsed.success){
    const {data}=await admin().from('sneaker_catalog').select('brand,model,style_code,colorway,description')
      .eq('id',parsed.data).eq('review_status','approved').maybeSingle();
    if(data)initialMatch={brand:data.brand,model:data.model,styleCode:data.style_code,colorway:data.colorway,
      description:data.description,retailPrice:null};
  }
  if(seller.seller_verified&&!initialMatch&&releaseId.success){
    const release=await findPublicDrop(await db(),releaseId.data).catch(()=>null);
    if(release)initialMatch=listingMatchFromRelease(release);
  }
  return <section className="mx-auto max-w-2xl space-y-5"><div className="flex flex-wrap items-center gap-3">{(!buyerDashboardPreview()||seller.seller_verified||independentQueueOnly)&&<SellerDrawer sellerId={seller.id} active="/sell?view=listings"/>}<h1>Post Sneakers</h1>
      {footwearLibraryEnabled()&&<Link href={footwearLibraryPath} className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">SoldKicks Footwear Library™</Link>}</div>
    {seller.seller_verified||pilotQueueOnly||independentQueueOnly?<ListingForm sellerId={seller.id} initialMatch={initialMatch} variantsEnabled={!pilotQueueOnly&&!independentQueueOnly&&listingVariantsPreview()} pilotQueueOnly={pilotQueueOnly} independentQueueOnly={independentQueueOnly} pilotDelegated={pilotDelegated}/>:<div className="panel space-y-2">
      <p>Marketplace posting is not available to this account yet. <Link className="underline" href="/profile?view=seller">Check your seller verification</Link>.</p>
      <p>Live auction setup alone does not unlock fixed-price listings. Use <Link className="underline" href="/seller-tools">Listing Check in Seller Tools</Link> to review your item without publishing.</p>
    </div>}
  </section>;
}
