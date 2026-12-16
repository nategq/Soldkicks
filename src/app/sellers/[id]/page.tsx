import {sellerSeo} from '@/lib/sneaker-search-metadata';
import SellerStorefront,{type StorefrontSearch} from './SellerStorefront';

export async function generateMetadata({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<StorefrontSearch>}){return sellerSeo(await params,await searchParams);}

export default async function SellerStorefrontPage({params,searchParams}:{
  params:Promise<{id:string}>;
  searchParams:Promise<StorefrontSearch>;
}){
  const [{id},search]=await Promise.all([params,searchParams]);
  return <SellerStorefront id={id} search={search}/>;
}
