import type {SupabaseClient} from '@supabase/supabase-js';
import {listingFields,type Listing} from './market';
import {prioritizeBuyerFeed,type FeedPreference} from './buyer-feed';
import type {LocalizedFootwearItem} from './localized-footwear';

export const homePageSize=20;
export const homeIndependentLimit=50;
export type HomeSneaker=Pick<Listing,'id'|'seller_id'|'listing_group_id'|'brand'|'model_name'|'photo_urls'|'price_cents'|'us_size'|'size_system'|'seller'|'product_category'|'apparel_size'|'footwear_sizing'|'footwear_category'> & {top_seller_bid?:boolean;ends_at?:string|null;high_bid_cents?:number|null};

async function homeFeedCards(client:SupabaseClient,official:boolean,count:number,signal?:AbortSignal) {
  if(!official){
    const query=client.rpc('home_independent_sneakers',{p_limit:Math.min(homeIndependentLimit,count+1)});
    const {data,error}=await (signal?query.abortSignal(signal):query);
    if(error) throw error;
    return data as HomeSneaker[];
  }
  const requests=Array.from({length:Math.ceil((count+1)/200)},(_,index)=>{
    const query=client.rpc('home_sneakers',{
      p_official:true,p_limit:Math.min(200,count+1-index*200),p_offset:index*200,
    });
    return signal?query.abortSignal(signal):query;
  });
  const results=await Promise.all(requests);
  const failure=results.find(result=>result.error);
  if(failure?.error) throw failure.error;
  const seen=new Set<string>();
  return results.flatMap(result=>result.data as HomeSneaker[]).filter(item=>{
    const key=item.id;
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}


export async function homeSneakers(client:SupabaseClient,official:boolean,count:number,signal?:AbortSignal,preference?:FeedPreference){
  const pool=preference?.category?Math.max(count,official?79:homeIndependentLimit):count;
  const items=await homeFeedCards(client,official,pool,signal);
  if(!preference?.category) return items;
  const groups=preference.size===null?[]:Array.from(new Set(items.flatMap(item=>item.listing_group_id?[item.listing_group_id]:[])));
  const variants=new Map<string,LocalizedFootwearItem[]>();
  for(let start=0;start<groups.length;start+=40){
    const query=client.from('sneaker_listings').select('listing_group_id,brand,us_size,size_system,product_category,footwear_sizing,footwear_category')
      .in('listing_group_id',groups.slice(start,start+40)).eq('is_official',official).eq('status','active').eq('listing_type','buy_now')
      .gt('variant_quantity',0);
    const result=await (signal?query.abortSignal(signal):query).overrideTypes<(LocalizedFootwearItem & {listing_group_id:string})[],{merge:false}>();
    for(const variant of result.data??[]){
      const group=variants.get(variant.listing_group_id)??[];
      group.push(variant);
      variants.set(variant.listing_group_id,group);
    }
  }
  return prioritizeBuyerFeed(items,preference,variants).slice(0,count+1);
}

export const marketPageSize=24;
export type MarketParams={listing?:string;page?:string;q?:string;type?:string;shop?:string};
export type MarketQuery={selected:string|null;page:number;search:string;type:'all'|'buy_now'|'timed_auction';userId:string|null};

export async function marketplaceItems(client:SupabaseClient, options:MarketQuery, signal?:AbortSignal) {
  const {page,search,type,selected,userId}=options;
  const query=client.from('sneaker_listings').select(listingFields).eq('status','active');
  if(type==='all') query.in('listing_type',['buy_now','timed_auction']);
  else query.eq('listing_type',type);
  if(selected) query.eq('id',selected);
  const now=new Date().toISOString();
  query.or('storefront_starts_at.is.null,storefront_starts_at.lte.'+now);
  query.or('ends_at.is.null,ends_at.gt.'+now+(userId?',and(storefront_duration_seconds.is.null,high_bidder_id.eq.'+userId+')':''));
  for(const word of search.split(/\s+/).filter(Boolean)){
    const pattern='"%'+word.replace(/[\\",()%_*]/g,'')+'%"';
    query.or(['brand','model_name','style_code_sku','condition'].map(field=>field+'.ilike.'+pattern).join(','));
  }
  const from=(page-1)*marketPageSize;
  query.order('created_at',{ascending:false}).order('id',{ascending:false}).range(from,from+marketPageSize);
  const {data,error}=await (signal?query.abortSignal(signal):query);
  if(error) throw error;
  return data as unknown as Listing[];
}
