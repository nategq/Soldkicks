import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {z} from 'zod';
import {admin} from './server';
import {listingFields,type Listing} from './market';
import {listingVariantsPreview} from './listing-variant-rollout';

export async function groupedStorefrontPage(client:SupabaseClient,{
  sellerId,excluded,offset,limit,
}:{sellerId?:string;excluded:string|null;offset:number;limit:number}){
  if(!listingVariantsPreview())return null;
  const {data,error}=await client.rpc(sellerId?'seller_storefront_grouped_listing_ids':'official_storefront_grouped_listing_ids',{
    p_excluded:excluded,p_offset:offset,p_limit:limit,...(sellerId?{p_seller:sellerId}:{}),
  });
  if(error)return {data:null,error};
  const keys=z.array(z.object({listing_id:z.uuid()})).max(200).safeParse(data);
  if(!keys.success)return {data:null,error:new Error('Invalid grouped inventory result')};
  const ids=keys.data.map(row=>row.listing_id);
  if(!ids.length)return {data:[],error:null};
  // Recheck public eligibility and scope under caller RLS; never use a service role for cards.
  let query=client.from('sneaker_listings').select(listingFields).in('id',ids).eq('status','active').is('moderated_at',null)
    .eq('is_official',!sellerId);
  if(sellerId)query=query.eq('seller_id',sellerId);
  const result=await query;
  if(result.error)return {data:null,error:result.error};
  const found=new Map((result.data as unknown as Listing[]).map(row=>[row.id,row]));
  return {data:ids.flatMap(id=>{const item=found.get(id);return item?[item]:[];}),error:null};
}

export async function currentVariantListing(client:SupabaseClient,id:string,sellerId?:string){
  if(!listingVariantsPreview())return null;
  // The curated RPC will not disclose private/mismatched inventory if an anchor has sold out.
  const {data,error}=await admin().rpc('get_listing_variant_options',{p_listing:id});
  if(error||!Array.isArray(data)||!data.length)return null;
  const candidate=z.uuid().safeParse(data[0]?.listing_id);
  if(!candidate.success)return null;
  let query=client.from('sneaker_listings').select(listingFields).eq('id',candidate.data).eq('status','active').is('moderated_at',null);
  if(sellerId)query=query.eq('seller_id',sellerId).eq('is_official',false);
  const found=await query.maybeSingle();
  return found.error?null:found.data as unknown as Listing|null;
}
