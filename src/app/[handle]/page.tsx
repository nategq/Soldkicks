import {sellerSeo} from '@/lib/sneaker-search-metadata';
import {notFound} from 'next/navigation';
import {configured,db} from '@/lib/server';
import SellerStorefront,{type StorefrontSearch} from '@/app/sellers/[id]/SellerStorefront';

export async function generateMetadata({params,searchParams}:{params:Promise<{handle:string}>;searchParams:Promise<StorefrontSearch>}){return sellerSeo(await params,await searchParams);}

export default async function StorefrontByHandle({params,searchParams}:{
  params:Promise<{handle:string}>;
  searchParams:Promise<StorefrontSearch>;
}){
  const [{handle},search]=await Promise.all([params,searchParams]);
  // Next can retain the encoded @ in dynamic App Router segments.
  const username=handle.replace(/^(?:@|%40)/i,'');
  // New handles are 3–24 characters; existing generated kicks_ handles are 38.
  if(!configured()||!/^[A-Za-z0-9_]{3,38}$/.test(username)) notFound();
  const client=await db();
  const {data,error}=await client.from('marketplace_profiles').select('id')
    .ilike('username',username.replaceAll('_','\\_')).maybeSingle();
  if(error) throw error;
  if(!data) notFound();
  return <SellerStorefront id={data.id} search={search} handleRoute/>;
}
