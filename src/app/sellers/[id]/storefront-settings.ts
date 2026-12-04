'use server';

import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {admin,requireMarketplaceAccess,RequestError,viewer} from '@/lib/server';
import {storefrontAccents,storefrontLivePositions,storefrontHref,type StorefrontAccent} from '@/lib/storefront';

const livePosition=z.enum(storefrontLivePositions);

const settings=z.object({
  store_name:z.string().trim().max(60),
  store_tagline:z.string().trim().max(120),
  store_accent:z.custom<StorefrontAccent>(value=>typeof value==='string'&&Object.hasOwn(storefrontAccents,value)),
  store_banner_path:z.string().regex(/^[0-9a-f-]{36}\/storefront\/[0-9a-f-]{36}\.(jpg|png|webp)$/).nullable(),
  store_live_position:livePosition.optional(),
  bio:z.string().trim().max(500),
});

export async function saveStorefront(input:unknown){
  const user=await viewer();
  if(!user) return {error:'Sign in to customize your storefront.'};
  try{await requireMarketplaceAccess(user.id);}
  catch(error){if(error instanceof RequestError)return {error:error.message};throw error;}
  const result=settings.safeParse(input);
  if(!result.success) return {error:'Check your store name, tagline, and photo.'};
  const fields=result.data;
  const client=admin();
  const profile=await client.from('marketplace_profiles').select('seller_verified,store_banner_path').eq('id',user.id).single();
  if(profile.error || !profile.data.seller_verified) return {error:'Complete seller verification to customize your storefront.'};
  if(fields.store_banner_path){
    if(!fields.store_banner_path.startsWith(user.id+'/')) return {error:'Choose a banner from your own account.'};
    if(fields.store_banner_path!==profile.data.store_banner_path){
      const banner=await client.storage.from('sneaker-photos').exists(fields.store_banner_path);
      if(banner.error||!banner.data) return {error:'The banner upload could not be verified.'};
    }
  }
  const {error,data}=await client.from('marketplace_profiles').update({
    ...fields,store_name:fields.store_name||null,store_tagline:fields.store_tagline||null,bio:fields.bio||null,
  }).eq('id',user.id).eq('seller_verified',true).select('username').maybeSingle();
  if(error||!data) return {error:'Your storefront could not be saved. Try again.'};
  revalidatePath('/sellers/'+user.id);
  revalidatePath(storefrontHref(data.username));
  revalidatePath('/[handle]','page');
  revalidatePath('/profile');
  revalidatePath('/marketplace');
  return {error:null};
}

export async function saveStorefrontLivePosition(input:unknown){
  const position=livePosition.safeParse(input);
  if(!position.success) return {error:'Choose a valid live video placement.'};
  const user=await viewer();
  if(!user) return {error:'Sign in to customize your storefront.'};
  try{await requireMarketplaceAccess(user.id);}
  catch(error){if(error instanceof RequestError)return {error:error.message};throw error;}
  const {error,data}=await admin().from('marketplace_profiles')
    .update({store_live_position:position.data}).eq('id',user.id).eq('seller_verified',true)
    .select('username').maybeSingle();
  if(error||!data) return {error:'Your storefront layout could not be saved.'};
  revalidatePath('/sellers/'+user.id);
  revalidatePath('/[handle]','page');
  revalidatePath('/marketplace');
  return {error:null};
}
