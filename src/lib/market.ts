export const brands=['Nike','Jordan','Adidas','New Balance','ASICS','Yeezy','Other Sneaker'] as const;
export const conditions=['Deadstock','VNDS','Pre-Owned'] as const;
export const boxes=['OG All','Replacement Box','No Box'] as const;
export const listingFields='*, seller:marketplace_profiles!sneaker_listings_seller_id_fkey(username), leader:marketplace_profiles!sneaker_listings_high_bidder_id_fkey(username)';
export type Listing={
  id:string; brand:string; model_name:string; style_code_sku:string; us_size:number;
  condition:string; box_status:string; photo_urls:string[]; listing_type:'buy_now'|'timed_auction'|'live_auction';
  price_cents:number; buy_now_cents:number|null; ends_at:string|null; high_bid_cents:number|null;
  high_bidder_id:string|null; status:string; seller:{username:string}|null; leader:{username:string}|null;
};
export type Room={id:string;title:string;status:string;pinned_listing_id:string|null};
export const dollars=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);

export async function send(path:string,body:object) {
  const result=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await result.json();
  if (!result.ok) throw new Error(data.error || 'Request failed');
  return data;
}
