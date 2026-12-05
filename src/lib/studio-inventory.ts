import type {SupabaseClient} from '@supabase/supabase-js';
import type {Listing} from './market';

export type InventoryItem=Pick<Listing,'id'|'brand'|'model_name'|'style_code_sku'|'product_category'|'apparel_size'|'footwear_sizing'|'main_color'|'size_system'|'us_size'|'photo_urls'|'price_cents'|'listing_type'|'status'|'ends_at'|'high_bid_cents'|'stream_id'|'live_auto_payment'>;
export type ManagedListing=InventoryItem & Pick<Listing,'listing_group_id'|'variant_quantity'|'description'|'condition'|'box_status'|'storefront_starts_at'|'storefront_duration_seconds'|'storefront_relisted_from'|'storefront_bid_messages_enabled'>;

export async function loadInventory(client:SupabaseClient,sellerId:string,liveOnly=false,includeVariants=false){
  const inventory:ManagedListing[]=[];
  const pageSize=500;
  for(let offset=0;;offset+=pageSize){
    const query=client.from('sneaker_listings')
      .select('id,brand,model_name,style_code_sku,product_category,apparel_size,footwear_sizing,main_color,size_system,us_size,photo_urls,price_cents,listing_type,status,description,condition,box_status,ends_at,high_bid_cents,stream_id,live_auto_payment,storefront_starts_at,storefront_duration_seconds,storefront_relisted_from,storefront_bid_messages_enabled'+(includeVariants?',listing_group_id,variant_quantity':''))
      .eq('seller_id',sellerId).order('created_at',{ascending:false}).order('id');
    if(liveOnly) query.eq('listing_type','live_auction');
    const {data,error}=await query.range(offset,offset+pageSize-1);
    if(error)throw error;
    inventory.push(...data as unknown as ManagedListing[]);
    if(data.length<pageSize)return inventory;
  }
}

export function canPin(item:InventoryItem){
  return item.listing_type==='live_auction'&&item.status==='queued';
}

// Self-only projection; no moderation reasons or another seller's rows.
export async function loadSuppressedStorefrontStarts(client:SupabaseClient){
  const {data,error}=await client.rpc('my_suppressed_storefront_starts');
  if(error||!Array.isArray(data))return [];
  return (data as {listing_id:string}[]).map(item=>item.listing_id);
}
