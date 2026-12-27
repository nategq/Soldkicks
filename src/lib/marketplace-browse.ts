import type {SupabaseClient} from '@supabase/supabase-js';
import type {MarketParams} from './inventory-feed';
import type {Listing} from './market';
import type {CardDetails} from './listing-card-data';

export const footwearBrowseCategories=[
  ['all','All sizes'],['men','Men’s'],['women','Women’s'],['kids','GS/Kids'],
] as const;
export type FootwearBrowseCategory=(typeof footwearBrowseCategories)[number][0];
export function footwearBrowseCategory(value:unknown):FootwearBrowseCategory{
  return value==='men'||value==='women'||value==='kids'?value:'all';
}

export const marketplacePreviewSize=12;
export const marketplaceResultsSize=24;
export type BrowseTab='all'|'live'|'sneakers';
export type BrowseCategory='sneakers'|'streetwear';
export type MarketplaceParams=MarketParams & {tab?:string;category?:string;footwear?:string};
export type BrowseOptions={tab:BrowseTab;category:BrowseCategory;type:'all'|'buy_now'|'timed_auction';search:string;page:number;footwear?:FootwearBrowseCategory;productionCategories?:boolean};
export type BrowseItem=Partial<Pick<Listing,'condition'>>&Pick<Listing,'id'|'seller_id'|'is_official'|'brand'|'model_name'|'photo_urls'|'price_cents'|'high_bid_cents'|'listing_type'|'us_size'|'size_system'|'product_category'|'apparel_size'|'footwear_sizing'|'footwear_category'|'seller'>&CardDetails;

export function parseMarketplaceParams(params:MarketplaceParams,productionCategories=false):BrowseOptions{
  const search=typeof params.q==='string'?params.q.trim().slice(0,100):'';
  const type=params.type==='buy_now'||params.type==='timed_auction'?params.type:'all';
  const category=params.category==='streetwear'?'streetwear':'sneakers';
  const footwear=productionCategories?footwearBrowseCategory(params.footwear):'all';
  const tab=params.tab==='all'||params.tab==='live'||params.tab==='sneakers'?params.tab:
    search||type!=='all'||category!=='sneakers'||params.page||footwear!=='all'?'sneakers':'all';
  const page=tab==='sneakers'&&typeof params.page==='string'?
    Math.min(4000,Math.max(1,Number.parseInt(params.page,10)||1)):1;
  return {tab,category,type,search,page,...(productionCategories?{productionCategories,footwear}:{})};
}

export function marketplaceHref(next:Pick<BrowseOptions,'tab'>&Partial<BrowseOptions>){
  const params=new URLSearchParams();
  if(next.tab!=='all') params.set('tab',next.tab);
  if(next.category==='streetwear') params.set('category',next.category);
  if(next.type&&next.type!=='all') params.set('type',next.type);
  if(next.category!=='streetwear'&&next.footwear&&next.footwear!=='all')params.set('footwear',next.footwear);
  if(next.search) params.set('q',next.search);
  if(next.tab==='sneakers'&&next.page&&next.page>1) params.set('page',String(next.page));
  return '/marketplace'+(params.size?'?'+params:'');
}

export async function loadMarketplaceCards(client:SupabaseClient,options:BrowseOptions,signal?:AbortSignal){
  const limit=options.tab==='all'?marketplacePreviewSize:marketplaceResultsSize;
  const params={p_type:options.type,p_search:options.search,p_limit:limit+1,p_offset:(options.page-1)*limit};
  const request=options.productionCategories&&options.category==='sneakers'
    ?client.rpc('production_marketplace_category_items',{...params,p_footwear_category:options.footwear??'all'})
    :client.rpc('marketplace_rotated_items',{...params,p_category:options.category});
  if(signal) request.abortSignal(signal);
  const {data,error}=await request;
  if(error) throw error;
  return data as BrowseItem[];
}
