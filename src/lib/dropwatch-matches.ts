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
  if(marketResult.error)console.warn('DropWatch marketplace lookup unavailable',marketResult.error.code);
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
