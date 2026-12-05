import {footwearLibraryEnabled,footwearLibraryPath} from '@/lib/footwear-library-rollout';
import DashboardDrawer from '@/components/DashboardDrawer';
import {accountEmailLinks} from '@/lib/account-email-links';
import {viewer} from '@/lib/server';

export default async function SellerDrawer({sellerId,active,hideStudio=false}:{sellerId:string;active:string;hideStudio?:boolean}){
  const user=await viewer();
  return <DashboardDrawer label="Seller navigation" active={active} items={[
    {label:'My Listings',href:'/sell?view=listings'},
    ...(footwearLibraryEnabled()?[{label:'Footwear Library™',href:footwearLibraryPath}]:[]),
    ...(!hideStudio?[{label:'Go Live Studio',href:'/sell/studio'}]:[]),
    {label:'Dropship Suppliers',href:'/sell/studio/dropship-suppliers'},
    {label:'Orders & Payouts',href:'/sell'},
    {label:'Storefront Settings',href:'/sellers/'+sellerId+'?view=settings'},
    ...(user?.id===sellerId?[{label:'SoldKicks Mail',href:'/profile/mail'},{label:'Email Setup 📧',href:'/profile/mail/setup'},...accountEmailLinks(user.email)]:[]),
  ]}/>;
}
