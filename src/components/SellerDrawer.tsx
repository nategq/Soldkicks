import {communityEnabled} from '@/lib/community-environment';
import {footwearLibraryEnabled,footwearLibraryPath} from '@/lib/footwear-library-rollout';
import DashboardDrawer from '@/components/DashboardDrawer';
import {accountEmailLinks} from '@/lib/account-email-links';
import {viewer} from '@/lib/server';

export default async function SellerDrawer({sellerId,active,hideStudio=false,canTrade=true}:{sellerId:string;active:string;hideStudio?:boolean;canTrade?:boolean}){
  const user=await viewer();
  return <DashboardDrawer label="Seller navigation" active={active} items={[
    {label:'My Listings',href:'/sell?view=listings'},
    {label:'Live Rooms',href:'/live-rooms'},
    ...(user?.id===sellerId&&communityEnabled()?[{label:'Community™ Live Chat',href:'/community'}]:[]),
    ...(footwearLibraryEnabled()?[{label:'Footwear Library™',href:footwearLibraryPath}]:[]),
    ...(canTrade&&!hideStudio?[{label:'Go Live Studio',href:'/sell/studio'}]:[]),
    ...(canTrade?[{label:'Dropship Suppliers',href:'/sell/studio/dropship-suppliers'}]:[]),
    {label:'Orders & Shipping',href:'/sell'},
    {label:'Sales & Payouts',href:'/sell?view=payouts'},
    ...(user?.id===sellerId?[{label:'My Storefront',href:'/sell?view=storefront'}]:[]),
    ...(canTrade?[{label:'Edit My Storefront',href:'/sellers/'+sellerId+'?view=settings'}]:[]),
    ...(user?.id===sellerId?[{label:'SmartScan™ — Automatic Scan',href:'/scan'},{label:'Take or Upload a Photo',href:'/scan/photo'},{label:'Seller Tools',href:'/seller-tools'},{label:'SoldKicks Mail',href:'/profile/mail'},{label:'Email Setup 📧',href:'/profile/mail/setup'},...accountEmailLinks(user.email)]:[]),
  ]}/>;
}
