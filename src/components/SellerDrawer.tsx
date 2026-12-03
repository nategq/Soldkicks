import DashboardDrawer from '@/components/DashboardDrawer';

export default function SellerDrawer({sellerId,active}:{sellerId:string;active:string}){
  return <DashboardDrawer label="Seller navigation" active={active} items={[
    {label:'My Listings',href:'/sell?view=listings'},
    {label:'Go Live Studio',href:'/sell/studio'},
    {label:'Orders & Payouts',href:'/sell'},
    {label:'Storefront Settings',href:'/sellers/'+sellerId+'?view=settings'},
  ]}/>;
}
