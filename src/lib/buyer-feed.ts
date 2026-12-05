import {localizedFootwear,type LocalizedFootwearItem} from './localized-footwear';
import type {SupabaseClient} from '@supabase/supabase-js';

export const preferenceCategories=['men','women','kids'] as const;
export type PreferenceCategory=typeof preferenceCategories[number];
export type FeedPreference={category:PreferenceCategory|null;size:number|null;trackStores:boolean};
export const defaultFeedPreference:FeedPreference={category:null,size:null,trackStores:true};
export const categoryText:Record<PreferenceCategory,string>={men:'Men’s',women:'Women’s',kids:'GS/Kids'};

export function preferredSizes(category:PreferenceCategory){
  const start=category==='kids'?4:3.5;
  const end=category==='kids'?7:16;
  return Array.from({length:(end-start)*2+1},(_,i)=>start+i/2);
}

export function parseFeedPreference(category:unknown,size:unknown,trackStores:boolean):FeedPreference|null{
  if(category==='all'&&(size===''||size===null)) return {...defaultFeedPreference,trackStores};
  if(!preferenceCategories.includes(category as PreferenceCategory)) return null;
  const selected=category as PreferenceCategory;
  if(size===''||size===null) return {category:selected,size:null,trackStores};
  if(typeof size!=='string'||!/^\d+(?:\.5)?$/.test(size)) return null;
  const numeric=Number(size);
  return preferredSizes(selected).includes(numeric)?{category:selected,size:numeric,trackStores}:null;
}

export async function loadBuyerFeedPreference(client:SupabaseClient){
  const {data,error}=await client.from('buyer_feed_preferences').select('category,preferred_us_size,track_store_views')
    .maybeSingle<{category:PreferenceCategory|null;preferred_us_size:number|null;track_store_views:boolean}>();
  return {preference:data?{category:data.category,size:data.preferred_us_size,trackStores:data.track_store_views}:defaultFeedPreference,unavailable:Boolean(error)};
}

function preferenceScore(item:LocalizedFootwearItem,{category,size}:FeedPreference){
  if(!category) return 0;
  const {category:itemCategory,equivalents}=localizedFootwear(item);
  if(itemCategory!==category&&!(itemCategory==='unisex'&&category!=='kids')) return 0;
  if(size===null) return 1;
  const sizeCode=category==='men'?'M':category==='women'?'W':'Y';
  if(equivalents.US){
    const labels=equivalents.US.slice(3).split(' / ');
    return labels.includes(category==='kids'?size+'Y':sizeCode+' '+size)?2:1;
  }
  const nativeScale=category==='men'?'mens':category==='women'?'womens':'youth';
  const isNative=item.footwear_sizing===nativeScale||(!item.footwear_sizing&&itemCategory===category);
  return isNative&&item.size_system==='US'&&Number(item.us_size)===size?2:1;
}

export type FeedRankingItem=LocalizedFootwearItem & {listing_group_id?:string|null};
export function prioritizeBuyerFeed<T extends FeedRankingItem>(
  items:readonly T[], preference:FeedPreference,variants:ReadonlyMap<string,LocalizedFootwearItem[]>=new Map(),
):T[]{
  if(!preference.category) return [...items];
  return items.map((item,index)=>({
    item,index,score:Math.max(preferenceScore(item,preference),...(item.listing_group_id?variants.get(item.listing_group_id)??[]:[])
      .map(variant=>preferenceScore(variant,preference))),
  })).sort((a,b)=>b.score-a.score||a.index-b.index).map(({item})=>item);
}
