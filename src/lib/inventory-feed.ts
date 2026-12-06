import {prioritizeBuyerFeed,type FeedPreference} from './buyer-feed';
import type {LocalizedFootwearItem} from './localized-footwear';
import type {SupabaseClient} from '@supabase/supabase-js';
import {listingFields,type Listing} from './market';
import {withCardDetails,type CardDetails} from './listing-card-data';
import {under150PriceFilter,type HomeBrand} from './discovery-filters';
export {homepageBrands,homepageBrand} from './discovery-filters';

export const homePageSize=20;
export const homeIndependentLimit=50;
export type HomeSneaker=Pick<Listing,'id'|'seller_id'|'brand'|'model_name'|'photo_urls'|'price_cents'|'us_size'|'size_system'|'seller'|'product_category'|'apparel_size'|'footwear_sizing'> & CardDetails & {top_seller_bid?:boolean;ends_at?:string|null;high_bid_cents?:number|null};

async function homeFeedCards(client:SupabaseClient,official:boolean,count:number,signal?:AbortSignal):Promise<HomeSneaker[]> {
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

export async function homeSneakers(client:SupabaseClient,official:boolean,count:number,signal?:AbortSignal,preference?:FeedPreference):Promise<HomeSneaker[]>{
  if(!preference?.category)return withCardDetails(client,await homeFeedCards(client,official,count,signal),signal);
  const pool=Math.max(count,official?79:homeIndependentLimit);
  const items=await homeFeedCards(client,official,pool,signal);
  if(!items.length)return items;
  const query=client.from('sneaker_listings').select('id,footwear_category').in('id',items.map(item=>item.id));
  const {data} = await (signal?query.abortSignal(signal):query).overrideTypes<({id:string}&Pick<LocalizedFootwearItem,'footwear_category'>)[],{merge:false}>();
  const tags=new Map(data?.map(({id,footwear_category})=>[id,footwear_category]));
  // Do not consult variant inventory or affect the age, status, or eligibility of a listing.
  return withCardDetails(client,prioritizeBuyerFeed(items.map(item=>({...item,footwear_category:tags.get(item.id)})),preference).slice(0,count+1),signal);
}

export const marketPageSize=24;
export type MarketParams={listing?:string;page?:string;q?:string;type?:string;shop?:string;footwear?:string;brand?:string;budget?:string;sort?:string};
export type MarketQuery={selected:string|null;page:number;search:string;type:'all'|'buy_now'|'timed_auction';userId:string|null;brand?:HomeBrand;budget?:'under-150';sort?:'ending'};

export async function marketplaceItems(client:SupabaseClient, options:MarketQuery, signal?:AbortSignal) {
  const {page,search,type,selected,userId,brand,budget,sort}=options;
  const query=client.from('sneaker_listings').select(listingFields).eq('status','active');
  if(type==='all') query.in('listing_type',['buy_now','timed_auction']);
  else query.eq('listing_type',type);
  if(selected) query.eq('id',selected);
  if(brand) query.ilike('brand',brand);
  if(budget==='under-150') query.or(under150PriceFilter);
  const now=new Date().toISOString();
  const discovery=!selected&&Boolean(brand||budget||sort);
  if(discovery){
    query.eq('product_category','sneakers').is('moderated_at',null).is('live_moderated_at',null)
      .or('is_official.eq.true,variant_quantity.is.null,variant_quantity.gt.0');
    if(userId){
      // RLS already suppresses these starts for everyone except their owner.
      // Match a public discovery view without altering the owner's management page.
      const request=client.rpc('my_suppressed_storefront_starts');
      const {data,error}=await (signal?request.abortSignal(signal):request);
      const suppressions=Array.isArray(data)?(data as {listing_id:string}[]).map(row=>row.listing_id):[];
      if(error||!Array.isArray(data)||suppressions.length>100||suppressions.some(id=>!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))){
        query.neq('seller_id',userId); // fail closed for own suppressed rows
      }else if(suppressions.length) query.not('id','in','('+suppressions.join(',')+')');
    }
  }
  query.or('storefront_starts_at.is.null,storefront_starts_at.lte.'+now);
  query.or('ends_at.is.null,ends_at.gt.'+now+(userId&&!discovery?',and(storefront_duration_seconds.is.null,high_bidder_id.eq.'+userId+')':''));
  for(const word of search.split(/\s+/).filter(Boolean)){
    const pattern='"%'+word.replace(/[\\",()%_*]/g,'')+'%"';
    query.or(['brand','model_name','style_code_sku','condition'].map(field=>field+'.ilike.'+pattern).join(','));
  }
  const from=(page-1)*marketPageSize;
  if(sort==='ending') query.gt('ends_at',now).order('ends_at',{ascending:true});
  else query.order('created_at',{ascending:false});
  query.order('id',{ascending:false}).range(from,from+marketPageSize);
  const {data,error}=await (signal?query.abortSignal(signal):query);
  if(error) throw error;
  return data as unknown as Listing[];
}
