import 'server-only';
import {createClient} from '@supabase/supabase-js';
import {cache} from 'react';
import {footwearLibraryEnabled,footwearLibraryPreview} from './footwear-library-rollout';
import {checkoutRoute} from './official-checkout-policy';
import {
  footwearLibraryPageSize,isFootwearLibraryProductId,
  type parseFootwearLibraryFilters,
} from './footwear-library-filters';

export type LibraryStyle={
  id:string;brand:string;model:string;colorway:string|null;style_code:string|null;category:string|null;
  description:string|null;retail_price_cents:number|null;reference_photo_path:string|null;available_quantity:number;
};
export type LibraryBrand={brand:string;available_quantity:number};
export type LibraryOffer={
  listing_id:string;seller_id:string|null;seller_name:string|null;is_official:boolean;size:number|null;
  size_system:string|null;condition:string|null;asking_price_cents:number|null;available_quantity:number;
};
export type LibraryProduct=LibraryStyle & {offers:LibraryOffer[];reference_photo_paths:string[];barcodes:string[]};

function publicLibraryClient(){
  if(!footwearLibraryEnabled())throw new Error('Footwear Library is disabled');
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!url||!key)throw new Error('Footwear Library is not configured');
  return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},
    global:{fetch:(input,init)=>fetch(input,{...init,cache:'no-store'})}});
}
export function footwearLibraryCheckoutMode(){
  const env=process.env;
  if(env.VERCEL_ENV==='production')return footwearLibraryEnabled(env)&&
    checkoutRoute(env,{is_official:true,listing_type:'buy_now'})==='official-live'?'official':'none';
  if(!footwearLibraryPreview(env)||env.STRIPE_MODE!=='test'||!env.STRIPE_SECRET_KEY?.startsWith('sk_test_'))return 'none';
  const independent=checkoutRoute(env,{is_official:false,listing_type:'buy_now'})==='configured';
  const official=checkoutRoute(env,{is_official:true,listing_type:'buy_now'})==='configured';
  return independent?(official?'sandbox-legacy':'sandbox-independent'):(official?'official':'none');
}
export async function searchFootwearLibrary(filters:ReturnType<typeof parseFootwearLibraryFilters>,limit=footwearLibraryPageSize){
  const size=Math.min(footwearLibraryPageSize,Math.max(1,limit));
  const {data,error}=await publicLibraryClient().rpc('footwear_library_search',{
    p_query:filters.query||null,p_brand:filters.brand||null,p_category:filters.category||null,
    p_in_stock:filters.stock,p_size:filters.size||null,p_size_system:filters.sizeSystem||null,
    p_condition:filters.condition||null,p_min_retail:filters.minRetail,p_max_retail:filters.maxRetail,
    p_offset:filters.offset,p_limit:size+1,p_checkout_mode:footwearLibraryCheckoutMode(),
  });
  if(error||!Array.isArray(data))throw new Error('Footwear Library search unavailable');
  return {styles:(data as LibraryStyle[]).slice(0,size),hasNext:data.length>size};
}
export async function readFootwearLibraryBrands(){
  const {data,error}=await publicLibraryClient().rpc('footwear_library_brands',{p_checkout_mode:footwearLibraryCheckoutMode()});
  if(error||!Array.isArray(data))throw new Error('Footwear Library brands unavailable');
  return data as LibraryBrand[];
}
export const readFootwearLibraryProduct=cache(async (id:string):Promise<LibraryProduct|null>=>{
  if(!isFootwearLibraryProductId(id))return null;
  const {data,error}=await publicLibraryClient().rpc('footwear_library_product',{p_id:id,p_checkout_mode:footwearLibraryCheckoutMode()});
  if(error)throw new Error('Footwear Library product unavailable');
  if(!data?.id)return null;
  const product=data as LibraryProduct;
  return {...product,offers:product.offers??[],reference_photo_paths:product.reference_photo_paths??[],barcodes:product.barcodes??[]};
});

export async function readFootwearLibrarySitemap(prefix:string,after:string|null,limit=1000){
  const {data,error}=await publicLibraryClient().rpc('footwear_library_sitemap',{p_after:after,p_limit:limit,p_prefix:prefix});
  if(error||!Array.isArray(data))throw new Error('Footwear Library sitemap unavailable');
  return (data as {id:string}[]).map(row=>row.id).filter(isFootwearLibraryProductId);
}
