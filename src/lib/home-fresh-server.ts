import 'server-only';
import {createClient} from '@supabase/supabase-js';
import {withCardDetails} from '@/lib/listing-card-data';
import {withHomeSellerExposureTokens} from '@/lib/home-seller-exposure-token';
import type {HomeSneaker} from '@/lib/inventory-feed';

export type FreshSellerCard=HomeSneaker&{tracking_token?:string|null};
export const homeFreshSellerLimit=50;

/** Deliberately cookie-free. Homepage discovery must not inherit seller/owner RLS exceptions. */
export async function loadHomeFreshSellerPage(signal?:AbortSignal):Promise<FreshSellerCard[]> {
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!url||!key)return [];
  const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const query=client.rpc('home_fresh_seller_page');
  const {data,error}=await (signal?query.abortSignal(signal):query);
  if(error||!Array.isArray(data))throw new Error('The Fresh on the Marketplace feed could not be loaded.');
  const seen=new Set<string>();
  const cards=(data as HomeSneaker[]).filter(({seller_id})=>{
    if(!seller_id||seen.has(seller_id))return false;
    seen.add(seller_id);
    return true;
  }).slice(0,homeFreshSellerLimit);
  return withHomeSellerExposureTokens(await withCardDetails(client,cards,signal));
}

