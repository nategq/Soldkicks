import type {FootwearSizing} from './footwear-sizing';
import type {LocalizedFootwearItem} from './localized-footwear';
export const brands=['Nike','Jordan','Adidas','New Balance','ASICS','Yeezy','Puma','Reebok','Converse','Vans','Saucony','HOKA','On','Salomon','Mizuno','Brooks','Under Armour','Skechers','Diadora','FILA','K-Swiss','Veja','Li-Ning','Anta','Other Sneaker'] as const;
export const colors=['Black','White','Gray','Brown','Beige','Red','Orange','Yellow','Green','Blue','Purple','Pink','Metallic','Multicolor','Other'] as const;
export const sizeSystems=['US','EU'] as const;
export type SizeSystem=(typeof sizeSystems)[number];
export const sizeRanges={US:{min:4,max:16},EU:{min:36,max:51}} as const;
export const conditions=['Not specified','Deadstock','VNDS','Pre-Owned'] as const;
export const boxes=['Not specified','OG All','Replacement Box','No Box'] as const;
export const conditionLabels:Record<(typeof conditions)[number],string>={
  'Not specified':'Condition not specified',
  Deadstock:'Brand new, never worn',
  VNDS:'Like new, lightly worn',
  'Pre-Owned':'Used, shows signs of wear',
};
export const boxLabels:Record<(typeof boxes)[number],string>={
  'Not specified':'Box status not specified',
  'OG All':'Original box and all original accessories',
  'Replacement Box':'Replacement box',
  'No Box':'No box',
};
export function formattedFootwearSize(size:number,system?:string|null,sizing?:FootwearSizing|null){
  const scale=system??'US';
  const label=sizing==='mens'?'Men’s':sizing==='womens'?'Women’s':null;
  return label?scale+' '+label+' '+size:scale+' '+size;
}
export const listingSize=({size_system,us_size,product_category,apparel_size,footwear_sizing}:Pick<Listing,'size_system'|'us_size'|'product_category'|'apparel_size'|'footwear_sizing'>)=>
  product_category==='streetwear'?(apparel_size??'Size not specified'):formattedFootwearSize(us_size,size_system,footwear_sizing);
export const listingFields='*, seller:marketplace_profiles!sneaker_listings_seller_id_fkey(username), leader:marketplace_profiles!sneaker_listings_high_bidder_id_fkey(username)';
export type Listing={
  listing_group_id?:string|null; variant_quantity?:number|null;
  live_auto_payment?:boolean; live_round_started_at?:string|null;
  storefront_bid_messages_enabled?:boolean; storefront_starts_at?:string|null; storefront_duration_seconds?:number|null; storefront_relisted_from?:string|null;
  id:string; seller_id:string; is_official?:boolean; is_dropship?:boolean; shipping_min_days?:number|null; shipping_max_days?:number|null; brand:string; model_name:string; style_code_sku:string; us_size:number;
  product_category?:'sneakers'|'streetwear'; footwear_category?:LocalizedFootwearItem['footwear_category']; apparel_size?:string|null; footwear_sizing?:FootwearSizing|null; size_system?:SizeSystem; main_color?:string|null; description?:string|null;
  ordinary_buy_now?:boolean;
  condition:(typeof conditions)[number]; box_status:(typeof boxes)[number]; photo_urls:string[]; listing_type:'buy_now'|'timed_auction'|'live_auction';
  stream_id?:string|null; price_cents:number; retail_price_cents?:number|null; buy_now_cents:number|null; ends_at:string|null; high_bid_cents:number|null;
  high_bidder_id:string|null; status:string; seller:{username:string}|null; leader:{username:string}|null;
};
export type Room={id:string;title:string;status:string;pinned_listing_id:string|null;auction_promo?:string};
export const dollars=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);

export async function send(path:string,body:object,method:'POST'|'PATCH'|'PUT'|'DELETE'='POST') {
  const result=await fetch('/api/'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await result.json();
  if (!result.ok) throw new Error(data.error || 'Request failed');
  return data;
}
