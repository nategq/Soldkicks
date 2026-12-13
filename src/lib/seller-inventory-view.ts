export const sellerInventoryModes = [
  {value:'all',label:'All listings'},
  {value:'buy_now',label:'Buy Now'},
  {value:'timed_auction',label:'Open for Bids'},
  {value:'live_auction',label:'Live Room inventory'},
] as const;

export function sellerInventoryView<T extends {listing_type:string;brand:string;model_name:string;style_code_sku:string}>(
  listings:readonly T[], mode:unknown, query:unknown,
) {
  const active=sellerInventoryModes.find(item=>item.value===mode)?.value??'all';
  const search=typeof query==='string'?query.trim().slice(0,80):'';
  const terms=search.toLowerCase().split(/\s+/).filter(Boolean);
  const matches=listings.filter(item=>{
    const description=[item.brand,item.model_name,item.style_code_sku].join(' ').toLowerCase();
    return terms.every(term=>description.includes(term));
  });
  return {
    active,search,
    summary:sellerInventoryModes.map(item=>({...item,count:item.value==='all'?matches.length:matches.filter(listing=>listing.listing_type===item.value).length})),
    listings:active==='all'?matches:matches.filter(item=>item.listing_type===active),
  };
}

export function sellerInventoryHref(mode:string,search:string){
  const params=new URLSearchParams({view:'listings'});
  if(mode!=='all')params.set('mode',mode);
  if(search)params.set('q',search);
  return '/sell?'+params+'#inventory';
}
