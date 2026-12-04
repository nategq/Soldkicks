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
