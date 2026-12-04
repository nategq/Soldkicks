import SellerStorefront,{type StorefrontSearch} from './SellerStorefront';

export default async function SellerStorefrontPage({params,searchParams}:{
  params:Promise<{id:string}>;
  searchParams:Promise<StorefrontSearch>;
}){
  const [{id},search]=await Promise.all([params,searchParams]);
  return <SellerStorefront id={id} search={search}/>;
}
