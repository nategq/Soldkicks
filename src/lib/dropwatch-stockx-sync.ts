import type {admin} from '@/lib/server';
import {fetchStockXExact} from './dropwatch-stockx-client';
import {stockXPhotosLicensed,rapidApiCredentialVerified} from './dropwatch-photo-rights';

export async function syncStockX(client:ReturnType<typeof admin>,now=new Date(),oneOff=false){
  const apiKey=process.env.RAPIDAPI_KEY?.trim();
  if(!apiKey||(!oneOff&&!rapidApiCredentialVerified()))return {status:'off'};
  const budget=oneOff?30:Number(process.env.DROPWATCH_STOCKX_REQUEST_BUDGET);
  if(!Number.isInteger(budget)||budget<1||budget>30)return {status:'budget-not-configured'};
  const {data,error}=await client.rpc('dropwatch_claim_stockx_exact',{p_manual:oneOff,p_max:budget})
    .abortSignal(AbortSignal.timeout(4000));
  if(error)throw error;
  const target=data?.[0] as {target_id:string;target_brand:string;target_sku:string}|undefined;
  if(!target)return {status:'no-eligible-target-or-budget'};
  const {product,remaining}=await fetchStockXExact({apiKey,brand:target.target_brand,sku:target.target_sku});
  if(!product)return {status:'no-exact-match',sku:target.target_sku,remaining};
  // StockX studio asset links can be discovered privately during a one-off test.
  // Only a licensed scheduled source can copy the image into a public record.
  const photoCandidate=product.image_url;
  const {error:cacheError}=await client.from('dropwatch_stockx_catalog').upsert({
    brand_key:product.brand.toLowerCase(),style_key:target.target_sku.toUpperCase().replace(/[^A-Z0-9]/g,''),
    model_key:product.model_name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),
    product:{...product,stockx_photo_candidate_url:photoCandidate,image_url:!oneOff&&stockXPhotosLicensed()?photoCandidate:null},
    last_seen:now.toISOString(),
  }).abortSignal(AbortSignal.timeout(5000));
  if(cacheError)throw cacheError;
  const {data:enriched,error:enrichError}=await client.rpc('dropwatch_enrich_stockx').abortSignal(AbortSignal.timeout(4000));
  if(enrichError)throw enrichError;
  return {status:'ok',sku:target.target_sku,remaining,hasPhotoCandidate:Boolean(photoCandidate),
    hasProviderDate:Boolean(product.release_date),hasUsMsrp:product.retail_price_cents!==null,enriched:Number(enriched??0)};
}
