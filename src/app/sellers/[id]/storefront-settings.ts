'use server';

import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {admin,requireMarketplaceAccess,RequestError,viewer} from '@/lib/server';
import {storefrontAccents,storefrontLivePositions,storefrontHref,type StorefrontAccent} from '@/lib/storefront';

import {boutiqueColor,boutiqueLayouts,ownedStorefrontAsset,socialLink,storefrontAssetPath,storefrontSocialHosts,type StorefrontSocial} from '@/lib/storefront-boutique';

const boutiqueNetworks=Object.keys(storefrontSocialHosts) as [StorefrontSocial,...StorefrontSocial[]];
const boutiqueAsset=z.string().regex(storefrontAssetPath).nullable().optional();
const boutiqueHex=z.string().refine(value=>boutiqueColor(value)!==null).nullable().optional();
const livePosition=z.enum(storefrontLivePositions);

const settings=z.object({
  store_name:z.string().trim().max(60),
  store_tagline:z.string().trim().max(120),
  store_accent:z.custom<StorefrontAccent>(value=>typeof value==='string'&&Object.hasOwn(storefrontAccents,value)),
  store_banner_path:z.string().regex(/^[0-9a-f-]{36}\/storefront\/[0-9a-f-]{36}\.(jpg|png|webp)$/).nullable(),
  store_live_position:livePosition.optional(),
  bio:z.string().trim().max(500),
  store_avatar_path:boutiqueAsset,
  store_wallpaper_path:boutiqueAsset,
  store_background_color:boutiqueHex,
  store_custom_accent:boutiqueHex,
  store_boutique_layout:z.enum(boutiqueLayouts).nullable().optional(),
  store_social_links:z.partialRecord(z.enum(boutiqueNetworks),z.string().trim().max(200)).nullable().optional(),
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
  for(const asset of [fields.store_avatar_path,fields.store_wallpaper_path]){
    if(!asset)continue;
    if(!ownedStorefrontAsset(asset,user.id))return {error:'Choose shop images from your own account.'};
    const image=await client.storage.from('sneaker-photos').exists(asset);
    if(image.error||!image.data)return {error:'The shop image upload could not be verified.'};
  }
  if(fields.store_social_links){
    for(const network of boutiqueNetworks){
      const value=fields.store_social_links[network];
      if(!value)delete fields.store_social_links[network];
      else{
        const href=socialLink(network,value);
        if(!href)return {error:'Enter a valid HTTPS profile link for '+network+'.'};
        fields.store_social_links[network]=href;
      }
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
