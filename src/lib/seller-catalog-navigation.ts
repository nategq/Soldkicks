export const sellerCatalogId='seller-catalog';
export const featuredListingId='featured-listing';
export const sellerCatalogPageSize=24;

export function sellerCatalogPage(value:unknown){
  if(typeof value!=='string'||!/^\d{1,6}$/.test(value))return 1;
  return Math.max(1,Number(value));
}

/** PostgREST ranges are inclusive; one extra result detects a next page. */
export function sellerCatalogWindow(page:number){
  const start=(page-1)*sellerCatalogPageSize;
  return {start,end:start+sellerCatalogPageSize};
}

export function sellerCatalogHref(base:string,listing?:string|null,page=1,anchor?:'featured'|'catalog'){
  const [pathname,query='']=base.split('?',2);
  const params=new URLSearchParams(query);
  if(listing)params.set('listing',listing);
  if(page>1)params.set('page',String(page));
  return pathname+(params.size?'?'+params:'')+(anchor?'#'+(anchor==='catalog'?sellerCatalogId:featuredListingId):'');
}

export const sellerCategoryFilters=[
  {value:'all',label:'All'},
  {value:'men',label:'Men'},
  {value:'women',label:'Women'},
  {value:'kids',label:'GS / Kids'},
] as const;

export type SellerCategoryFilter=(typeof sellerCategoryFilters)[number]['value'];
export type SellerCategory='men'|'women'|'unisex'|'kids';

export function sellerCategoryFilter(value:unknown):SellerCategoryFilter{
  return value==='men'||value==='women'||value==='kids'?value:'all';
}

export function sellerCategoryMatches(filter:SellerCategoryFilter,category:unknown){
  if(filter==='all')return true;
  return category===filter||(category==='unisex'&&(filter==='men'||filter==='women'));
}

/** Distinct from Marketplace's product-category filter. No locale enters stock URLs. */
export function sellerCatalogOptions(href:string,filter:SellerCategoryFilter,swipe=false){
  const [main,hash]=href.split('#',2);
  const [pathname,query='']=main.split('?',2);
  const params=new URLSearchParams(query);
  if(filter==='all')params.delete('footwear');
  else params.set('footwear',filter);
  if(swipe)params.set('swipe','1');
  else params.delete('swipe');
  return pathname+(params.size?'?'+params:'')+(hash?'#'+hash:'');
}
