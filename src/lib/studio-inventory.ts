import type {SupabaseClient} from '@supabase/supabase-js';
import type {Listing} from './market';

export type InventoryItem=Pick<Listing,'id'|'brand'|'model_name'|'main_color'|'size_system'|'us_size'|'photo_urls'|'price_cents'|'listing_type'|'status'>;
export type ManagedListing=InventoryItem & Pick<Listing,'description'|'condition'|'box_status'>;

export async function loadInventory(client:SupabaseClient,sellerId:string){
  const inventory:ManagedListing[]=[];
  const pageSize=500;
  for(let offset=0;;offset+=pageSize){
    const {data,error}=await client.from('sneaker_listings')
      .select('id,brand,model_name,main_color,size_system,us_size,photo_urls,price_cents,listing_type,status,description,condition,box_status')
      .eq('seller_id',sellerId).order('created_at',{ascending:false}).order('id')
      .range(offset,offset+pageSize-1);
    if(error)throw error;
    inventory.push(...data);
    if(data.length<pageSize)return inventory;
  }
}

export function canPin(item:InventoryItem){
  return (item.listing_type==='buy_now'&&item.status==='active')||
    (item.listing_type==='live_auction'&&item.status==='queued');
}
