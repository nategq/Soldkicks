'use server';

import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {configured,db,viewer} from '@/lib/server';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import {parseFeedPreference} from '@/lib/buyer-feed';

export type BuyerPreferenceResult={kind:'idle'|'saved'|'invalid'|'unavailable'};
export async function saveBuyerPreference(_previous:BuyerPreferenceResult,form:FormData):Promise<BuyerPreferenceResult>{
  const preference=parseFeedPreference(form.get('category'),form.get('size'),form.get('trackStores')==='on');
  if(!preference) return {kind:'invalid'};
  if(!buyerDashboardPreview()||!configured()||!await viewer()) return {kind:'unavailable'};
  const {error}=await (await db()).rpc('save_buyer_feed_preference',{
    p_category:preference.category,p_us_size:preference.size,p_track:preference.trackStores,
  });
  if(error) return {kind:'unavailable'};
  revalidatePath('/profile');
  revalidatePath('/');
  return {kind:'saved'};
}

export type FavoriteSellerResult={favorite:boolean;error?:boolean};
export async function setFavoriteSeller(sellerId:string,previous:FavoriteSellerResult,form:FormData):Promise<FavoriteSellerResult>{
  const requested=form.get('favorite');
  if((requested!=='1'&&requested!=='0')||!z.uuid().safeParse(sellerId).success||!buyerDashboardPreview()||!configured()||!await viewer())
    return {...previous,error:true};
  const {data,error}=await (await db()).rpc('set_buyer_seller_favorite',{p_seller:sellerId,p_favorite:requested==='1'});
  if(error||typeof data!=='boolean') return {...previous,error:true};
  revalidatePath('/profile');
  revalidatePath('/sellers/[id]','page');
  revalidatePath('/[handle]','page');
  return {favorite:data};
}
