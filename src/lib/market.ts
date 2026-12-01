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
export const listingSize=({size_system,us_size}:Pick<Listing,'size_system'|'us_size'>)=>`${size_system??'US'} ${us_size}`;
export const listingFields='*, seller:marketplace_profiles!sneaker_listings_seller_id_fkey(username), leader:marketplace_profiles!sneaker_listings_high_bidder_id_fkey(username)';
export type Listing={
  id:string; seller_id:string; brand:string; model_name:string; style_code_sku:string; us_size:number;
  size_system?:SizeSystem; main_color?:string|null; description?:string|null;
  condition:(typeof conditions)[number]; box_status:(typeof boxes)[number]; photo_urls:string[]; listing_type:'buy_now'|'timed_auction'|'live_auction';
  stream_id?:string|null; price_cents:number; buy_now_cents:number|null; ends_at:string|null; high_bid_cents:number|null;
  high_bidder_id:string|null; status:string; seller:{username:string}|null; leader:{username:string}|null;
};
export const liveRoomFields='*, host:marketplace_profiles!live_streams_seller_id_fkey(username), pinned:sneaker_listings!live_streams_pinned_listing_id_fkey(brand,model_name,photo_urls)';
export type Room={id:string;title:string;status:string;pinned_listing_id:string|null;seller_id?:string;host?:{username:string}|null;pinned?:{brand:string;model_name:string;photo_urls:string[]}|null};
export const dollars=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);

export async function send(path:string,body:object,method:'POST'|'PATCH'|'DELETE'='POST') {
  const result=await fetch('/api/'+path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await result.json();
  if (!result.ok) throw new Error(data.error || 'Request failed');
  return data;
}
