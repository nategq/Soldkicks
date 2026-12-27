import type {SupabaseClient} from '@supabase/supabase-js';
import type {MarketParams} from './inventory-feed';
import type {Listing} from './market';
import type {CardDetails} from './listing-card-data';
import {
  hasMarketplaceFilters,marketplaceCentsToPriceParam,marketplacePagination,
  normalizeMarketplaceFilters,type MarketplaceSort,
} from './marketplace-filters.mjs';

export type {MarketplaceSort};

export const footwearBrowseCategories=[
  ['all','All sizes'],['men','Men’s'],['women','Women’s'],['kids','GS/Kids'],
] as const;
export type FootwearBrowseCategory=(typeof footwearBrowseCategories)[number][0];
export function footwearBrowseCategory(value:unknown):FootwearBrowseCategory{
  return value==='men'||value==='women'||value==='kids'?value:'all';
}

export const marketplacePreviewSize=12;
export const marketplaceResultsSize=24;
// Phase 12 full-catalog search RPC. Defined only by the release candidate
// supabase/release-candidates/soldkicks-phase12-marketplace-search.sql;
// it is not applied by default and must never be called until that
// candidate (and its storefront-production prerequisite) is live.
export const marketplaceSearchRpc='marketplace_search_items';
export type BrowseTab='all'|'live'|'sneakers';
export type BrowseCategory='sneakers'|'streetwear';
// URL parameters: q, type, category, footwear, page, plus the Phase 12
// full-catalog filters brand, size, condition, minPrice, maxPrice (dollars)
// and sort (featured|price-asc|price-desc|size-asc).
export type MarketplaceParams=MarketParams & {
  tab?:string;category?:string;footwear?:string;
  brand?:string;size?:string;condition?:string;
  minPrice?:string;maxPrice?:string;sort?:string;
};
export type BrowseOptions={
  tab:BrowseTab;category:BrowseCategory;type:'all'|'buy_now'|'timed_auction';
  search:string;page:number;footwear?:FootwearBrowseCategory;productionCategories?:boolean;
  // Phase 12 filters, always populated by parseMarketplaceParams. Optional in
  // the type so existing callers that build options by hand keep compiling;
  // loaders treat missing values as unset.
  brand?:string|null;size?:number|null;condition?:string|null;
  minPriceCents?:number|null;maxPriceCents?:number|null;sort?:MarketplaceSort;
  // Opt-in gate for the candidate search RPC. Default false: the legacy
  // browse RPCs are used and the filters above only refine the loaded page
  // client-side. Set true only after the candidate SQL is applied.
  serverSearch?:boolean;
};
export type BrowseItem=Partial<Pick<Listing,'condition'|'listing_group_id'|'footwear_category'|'ends_at'>>&
  Pick<Listing,'id'|'seller_id'|'is_official'|'brand'|'model_name'|'photo_urls'|'price_cents'|'high_bid_cents'|'listing_type'|'us_size'|'size_system'|'product_category'|'apparel_size'|'footwear_sizing'|'seller'>&
  CardDetails&{created_at?:string};
export type MarketplaceSearchResult={
  // Up to pageSize+1 rows, matching loadMarketplaceCards: the extra row is
  // the legacy "there is a next page" probe. Slice to pageSize for display.
  items:BrowseItem[];totalCount:number|null;page:number;pageSize:number;
  pageCount:number|null;hasPreviousPage:boolean;hasNextPage:boolean;
};

export function parseMarketplaceParams(params:MarketplaceParams,productionCategories=false):BrowseOptions{
  const search=typeof params.q==='string'?params.q.trim().slice(0,100):'';
  const type=params.type==='buy_now'||params.type==='timed_auction'?params.type:'all';
  const category=params.category==='streetwear'?'streetwear':'sneakers';
  const footwear=productionCategories?footwearBrowseCategory(params.footwear):'all';
  const filters=normalizeMarketplaceFilters(params);
  const tab=params.tab==='all'||params.tab==='live'||params.tab==='sneakers'?params.tab:
    search||type!=='all'||category!=='sneakers'||params.page||footwear!=='all'||hasMarketplaceFilters(filters)?'sneakers':'all';
  const page=tab==='sneakers'&&typeof params.page==='string'?
    Math.min(4000,Math.max(1,Number.parseInt(params.page,10)||1)):1;
  return {tab,category,type,search,page,...filters,...(productionCategories?{productionCategories,footwear}:{})};
}

export function marketplaceHref(next:Pick<BrowseOptions,'tab'>&Partial<BrowseOptions>){
  const params=new URLSearchParams();
  if(next.tab!=='all') params.set('tab',next.tab);
  if(next.category==='streetwear') params.set('category',next.category);
  if(next.type&&next.type!=='all') params.set('type',next.type);
  if(next.category!=='streetwear'&&next.footwear&&next.footwear!=='all')params.set('footwear',next.footwear);
  if(next.search) params.set('q',next.search);
  if(next.brand) params.set('brand',next.brand);
  if(next.size!=null) params.set('size',String(next.size));
  if(next.condition) params.set('condition',next.condition);
  const minPrice=marketplaceCentsToPriceParam(next.minPriceCents);
  if(minPrice!=null) params.set('minPrice',minPrice);
  const maxPrice=marketplaceCentsToPriceParam(next.maxPriceCents);
  if(maxPrice!=null) params.set('maxPrice',maxPrice);
  if(next.sort&&next.sort!=='featured') params.set('sort',next.sort);
  if(next.tab==='sneakers'&&next.page&&next.page>1) params.set('page',String(next.page));
  return '/marketplace'+(params.size?'?'+params:'');
}

function browseLimit(options:BrowseOptions){
  return options.tab==='all'?marketplacePreviewSize:marketplaceResultsSize;
}

// Full-catalog search through the candidate RPC, with the total number of
// matching listing groups so callers can render real pagination instead of
// guessing from a limit+1 probe. Only call this (or set serverSearch) once
// the candidate SQL is applied; there is no silent fallback to the legacy
// RPCs, because that would quietly return unfiltered results.
export async function loadMarketplaceSearch(
  client:SupabaseClient,options:BrowseOptions,signal?:AbortSignal,
):Promise<MarketplaceSearchResult>{
  const limit=browseLimit(options);
  const filters=normalizeMarketplaceFilters(options);
  const request=client.rpc(marketplaceSearchRpc,{
    p_category:options.category,
    p_type:options.type,
    p_search:options.search,
    p_brand:filters.brand,
    p_size:filters.size,
    p_condition:filters.condition,
    p_min_price_cents:filters.minPriceCents,
    p_max_price_cents:filters.maxPriceCents,
    p_sort:filters.sort,
    p_footwear_category:options.category==='sneakers'?(options.footwear??'all'):'all',
    p_limit:limit+1,
    p_offset:(options.page-1)*limit,
  });
  if(signal) request.abortSignal(signal);
  const {data,error}=await request;
  if(error) throw error;
  // Candidate RPC returns {items,total_count}; a bare array is tolerated so a
  // shape drift degrades to "total unknown" instead of crashing the page.
  const envelope=(data??{}) as {items?:unknown;total_count?:unknown};
  const items=(Array.isArray(data)?data:Array.isArray(envelope.items)?envelope.items:[]) as BrowseItem[];
  const totalCount=typeof envelope.total_count==='number'&&Number.isFinite(envelope.total_count)
    ?Math.max(0,Math.floor(envelope.total_count)):null;
  const pagination=marketplacePagination(totalCount,options.page,limit);
  return {
    items,totalCount,page:options.page,pageSize:limit,
    pageCount:pagination.pageCount,
    hasPreviousPage:pagination.hasPreviousPage,
    hasNextPage:pagination.hasNextPage??items.length>limit,
  };
}

export async function loadMarketplaceCards(client:SupabaseClient,options:BrowseOptions,signal?:AbortSignal){
  if(options.serverSearch) return (await loadMarketplaceSearch(client,options,signal)).items;
  const limit=browseLimit(options);
  const params={p_type:options.type,p_search:options.search,p_limit:limit+1,p_offset:(options.page-1)*limit};
  const request=options.productionCategories&&options.category==='sneakers'
    ?client.rpc('production_marketplace_category_items',{...params,p_footwear_category:options.footwear??'all'})
    :client.rpc('marketplace_rotated_items',{...params,p_category:options.category});
  if(signal) request.abortSignal(signal);
  const {data,error}=await request;
  if(error) throw error;
  return data as BrowseItem[];
}
