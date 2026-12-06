import type {SupabaseClient} from '@supabase/supabase-js';
import {admin} from '@/lib/server';

type Match={id:string;price_cents:number;us_size:number;size_system:string|null;listing_type:string};

export async function getDropWatchMatches(client:SupabaseClient,brand:string,styleCode:string|null){
  const style=styleCode?.trim();
  if(!style||!brand.trim())return {catalogMatch:false,listings:[] as Match[]};

  const inventory=client.rpc('dropwatch_market_matches',{p_brand:brand,p_style:style});
  // Catalog rows are private; expose only whether a public release matches an approved SKU.
  const catalog=process.env.SUPABASE_SERVICE_ROLE_KEY
    ?admin().rpc('dropwatch_catalog_match',{p_brand:brand,p_style:style})
    :null;
  const [marketResult,catalogResult]=await Promise.all([inventory,catalog]);
  if(marketResult.error)throw new Error('DropWatch marketplace lookup unavailable');
  if(catalogResult?.error)console.warn('DropWatch catalog lookup unavailable',catalogResult.error.code);
  return {
    catalogMatch:catalogResult?.data===true,
    listings:(marketResult.data??[]) as Match[],
  };
}

export async function findDropWatchRelease(client:SupabaseClient,brand:string|null,styleCode:string|null){
  if(!styleCode?.trim())return undefined;
  const query=client.from('releases').select('id').eq('published',true).eq('style_key',styleCode.trim().toUpperCase());
  if(brand?.trim())query.eq('brand_key',brand.trim().toLowerCase());
  const {data,error}=await query.limit(2);
  if(error){
    console.warn('SmartScan DropWatch lookup unavailable',error.code);
    return undefined;
  }
  return data?.length===1?String(data[0].id):undefined;
}

// Use the same non-reserving eligibility inputs as Official checkout. This path does not
// open Stripe sessions, read customer data or enable gated independent-seller payments.
export async function getDirectDropOffers(matches:Awaited<ReturnType<typeof getDropWatchMatches>>|null){
  if(!matches)return null;
  const {officialLiveCheckoutEnabled}=await import('./official-checkout-policy');
  const {productionStorefrontEnabled}=await import('./storefront-production-rollout.mjs');
  if(!officialLiveCheckoutEnabled(process.env))return [] as Match[];
  const candidates=matches.listings.filter(item=>item.listing_type==='buy_now');
  if(!candidates.length)return [] as Match[];
  const client=admin();
  const fields='id,is_official,status,price_cents,listing_type,moderated_at,storefront_duration_seconds,storefront_starts_at';
  const ids=candidates.map(item=>item.id);
  const grouped=productionStorefrontEnabled(process.env);
  const [rows,stock]=await Promise.all([
    client.from('sneaker_listings').select(grouped?fields+',listing_group_id':fields).in('id',ids),
    client.from('official_inventory').select('listing_id,supplier_id,enabled,available_units').in('listing_id',ids),
  ]);
  if(rows.error||stock.error)return null;
  const inStock=new Map(stock.data.filter(item=>item.enabled&&item.available_units>0).map(item=>[item.listing_id,item]));
  type OfferState={id:string;is_official:boolean;status:string;listing_type:string;price_cents:number;moderated_at:string|null;
    storefront_duration_seconds:number|null;storefront_starts_at:string|null;listing_group_id?:string|null};
  const allowed=(rows.data as unknown as OfferState[]).filter(item=>item.is_official&&item.status==='active'&&item.listing_type==='buy_now'&&
    item.price_cents>0&&!item.moderated_at&&item.storefront_duration_seconds==null&&
    (!item.storefront_starts_at||Date.parse(item.storefront_starts_at)<=Date.now())&&
    (!('listing_group_id' in item)||!item.listing_group_id)&&inStock.has(item.id));
  const supplierIds=[...new Set(allowed.flatMap(item=>{const id=inStock.get(item.id)?.supplier_id;return id?[id]:[];}))];
  const suppliers=supplierIds.length?await client.from('official_suppliers').select('id').in('id',supplierIds).eq('approved',true).eq('active',true):null;
  if(suppliers?.error)return null;
  const approved=new Set(suppliers?.data?.map(item=>item.id)??[]);
  const offerIds=await Promise.all(allowed.map(async item=>{
    const supplier=inStock.get(item.id)?.supplier_id;
    if(supplier&&!approved.has(supplier))return null;
    const {data,error}=await client.rpc('marketplace_listing_allows_new_trade',{p_listing:item.id,p_buyer:null});
    if(error)throw new Error('DirectDrop eligibility unavailable');
    return data===true?item.id:null;
  }));
  return candidates.filter(item=>offerIds.includes(item.id));
}
