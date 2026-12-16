import type {Metadata} from 'next';
import {createClient} from '@supabase/supabase-js';
import {appShareImage} from './app-sharing';
import {formattedFootwearSize} from './market';
import {storefrontHref} from './storefront';

type Search=Record<string,string|string[]|undefined>;
const isId=(value:unknown):value is string=>typeof value==='string'&&/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
const clean=(s:unknown,max:number)=>typeof s==='string'?s.replace(/\s+/g,' ').trim().slice(0,max):'';
const client=()=>{
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url&&key?createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}}):null;
};
function metadata(path:string,title:string,description:string,index:boolean,photo?:string):Metadata{
  const images=[photo?{url:photo,alt:title}:appShareImage];
  const social={title:title+' | SoldKicks',description,images};
  return {title,description,alternates:{canonical:path},openGraph:{...social,siteName:'SoldKicks',type:'website',url:path},
    twitter:{...social,card:'summary_large_image'},...(!index?{robots:{index:false,follow:true}}:{})};
}
const marketDescription='Browse sneaker listings from independent sellers and boutiques. Explore brands, sizes, conditions and photos on SoldKicks.';
export function marketSeo(search:Search){
  if(isId(search.listing))return listingSeo('/marketplace',search.listing);
  const filtered=['listing','shop','tab','category','footwear','q','brand','budget','type','sort','page'].some(k=>search[k]!==undefined);
  return metadata('/marketplace','Sneaker Marketplace',marketDescription,!filtered);
}
export async function sellerSeo(params:{id?:string;handle?:string},search:Search){
  const base=()=>metadata('/marketplace','Sneaker Seller Storefront',marketDescription,false);
  const db=client(),alias=params.handle?.replace(/^(?:@|%40)/i,'');
  if(!db||search.view==='settings'||(params.id?!isId(params.id):!/^[a-z\d_]{3,38}$/i.test(alias??'')))return base();
  const query=db.from('marketplace_profiles').select('id,username');
  const {data:seller}=await (params.id?query.eq('id',params.id):query.ilike('username',(alias??'').replaceAll('_','\\_'))).maybeSingle();
  if(!seller?.username)return base();
  const path=storefrontHref(seller.username);
  if(isId(search.listing))return listingSeo(path,search.listing,seller.id);
  return metadata(path,'@'+seller.username+' Sneaker Storefront','Browse sneaker listings and seller information for @'+seller.username+' on SoldKicks.',!['listing','page','footwear','view','from'].some(k=>search[k]!==undefined));
}
async function listingSeo(path:string,id:string,sellerId?:string){
  const fallback=()=>metadata(path,'Sneaker Listings',marketDescription,false);
  const db=client();
  if(!db)return fallback();
  const now=new Date().toISOString();
  let q=db.from('sneaker_listings').select('brand,model_name,us_size,size_system,footwear_sizing,condition,main_color,style_code_sku,photo_urls')
    .eq('id',id).eq('status','active').eq('listing_type','buy_now').eq('product_category','sneakers')
    .is('moderated_at',null).is('live_moderated_at',null)
    .or('storefront_starts_at.is.null,storefront_starts_at.lte.'+now)
    .or('ends_at.is.null,ends_at.gt.'+now)
    .or('variant_quantity.is.null,variant_quantity.gt.0');
  q=sellerId?q.eq('seller_id',sellerId).eq('is_official',false):q.eq('is_official',true);
  const {data}=await q.maybeSingle();
  if(!data)return fallback();
  const name=[clean(data.brand,30),clean(data.model_name,72)].filter(Boolean).join(' ');
  if(!name)return fallback();
  const size=typeof data.us_size==='number'&&Number.isFinite(data.us_size)?formattedFootwearSize(data.us_size,data.size_system,data.footwear_sizing):'';
  const condition=data.condition==='Not specified'?'':clean(data.condition,26);
  const title=[name,size,condition].filter(Boolean).join(' · ');
  const description=clean([name,size&&'Size '+size,condition&&'Condition: '+condition,clean(data.main_color,28),data.style_code_sku&&'Style code: '+clean(data.style_code_sku,35),'See photos and listing details on SoldKicks.'].filter(Boolean).join('. '),180);
  const photo=Array.isArray(data.photo_urls)?data.photo_urls.find((item:unknown)=>typeof item==='string'&&/^https:\/\//i.test(item)):undefined;
  // Listing views remain out of the index until canonical detail and checkout eligibility are verified.
  return metadata(path+'?listing='+id,title,description,false,photo);
}
