import type {admin} from '@/lib/server';
import {fetchStockXExact} from './dropwatch-stockx-client';
import {stockXPhotosLicensed,rapidApiCredentialVerified} from './dropwatch-photo-rights';

export const STOCKX_MAX_REQUESTS=40;
export const stockXFreeHardCapVerified=(value=process.env.DROPWATCH_STOCKX_FREE_HARD_CAP_VERIFIED)=>value==='verified';
const providerBufferFor=(budget:number)=>budget>36?0:4;

export function stockXRequestBudget(env:Record<string,string|undefined>=process.env){
  const raw=env.DROPWATCH_STOCKX_REQUEST_BUDGET?.trim();
  if(!raw||!/^\d{1,2}$/.test(raw))return null;
  const budget=Number(raw);
  return budget>=1&&budget<=STOCKX_MAX_REQUESTS?budget:null;
}

export async function syncStockX(client:ReturnType<typeof admin>,now=new Date(),oneOff=false){
  const apiKey=process.env.RAPIDAPI_KEY?.trim();
  if(!apiKey||!rapidApiCredentialVerified())return {status:'off'};
  // The proxy’s display flag does not itself verify a commercial license.
  if(!oneOff&&stockXPhotosLicensed()&&process.env.DROPWATCH_STOCKX_SOURCE_LICENSE_CONFIRMED==='verified'){
    const {error:publishError}=await client.rpc('dropwatch_autopublish_month_stockx_photos').abortSignal(AbortSignal.timeout(4000));
    if(publishError)throw publishError;
  }
  // A rotated key and an app-side budget do not establish a provider billing hard stop.
  if(!stockXFreeHardCapVerified())return {status:'provider-cap-unverified'};
  const budget=stockXRequestBudget();
  if(budget===null)return {status:'budget-not-configured'};
  const {data,error}=await client.rpc('dropwatch_claim_stockx_exact',{p_manual:oneOff,p_max:budget})
    .abortSignal(AbortSignal.timeout(4000));
  if(error)throw error;
  const target=data?.[0] as {target_id:string;target_brand:string;target_sku:string}|undefined;
  if(!target)return {status:'no-eligible-target-or-budget'};
  const recordQuota=async (remaining:number|null,resetSeconds:number|null,free40:boolean)=>{
    const {error}=await client.rpc('dropwatch_record_stockx_quota',{
      p_target:target.target_id,p_remaining:remaining,p_reset_seconds:resetSeconds,p_free_40:free40,
    }).abortSignal(AbortSignal.timeout(4000));
    if(error)throw error;
  };
  const {product,remaining,quota}=await fetchStockXExact({apiKey,brand:target.target_brand,sku:target.target_sku,useFullFreeQuota:budget>36})
    .catch(async error=>{
      if(error instanceof Error&&/HTTP (401|403|429)\b/.test(error.message))
        await recordQuota(0,2678400,false);
      throw error;
    });
  await recordQuota(quota.remaining,quota.resetSeconds,quota.free40);
  const mayRequestMore=quota.free40&&quota.resetSeconds!==null&&remaining!==null&&remaining>providerBufferFor(budget);
  if(!product)return {status:'no-exact-match',sku:target.target_sku,remaining,mayRequestMore};
  // StockX studio asset links can be discovered privately during a one-off test.
  // The current-month publishing step separately handles licensed first-25 images.
  const photoCandidate=product.image_url;
  const {error:cacheError}=await client.from('dropwatch_stockx_catalog').upsert({
    brand_key:product.brand.toLowerCase(),style_key:target.target_sku.toUpperCase().replace(/[^A-Z0-9]/g,''),
    model_key:product.model_name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),
    product:{...product,stockx_photo_candidate_url:photoCandidate,image_url:null},
    last_seen:now.toISOString(),
  }).abortSignal(AbortSignal.timeout(5000));
  if(cacheError)throw cacheError;
  if(!oneOff&&stockXPhotosLicensed()&&process.env.DROPWATCH_STOCKX_SOURCE_LICENSE_CONFIRMED==='verified'){
    const {error:publishError}=await client.rpc('dropwatch_autopublish_month_stockx_photos').abortSignal(AbortSignal.timeout(4000));
    if(publishError)throw publishError;
  }
  const {data:enriched,error:enrichError}=await client.rpc('dropwatch_enrich_stockx').abortSignal(AbortSignal.timeout(4000));
  if(enrichError)throw enrichError;
  return {status:'ok',sku:target.target_sku,remaining,mayRequestMore,hasPhotoCandidate:Boolean(photoCandidate),
    hasProviderDate:Boolean(product.release_date),hasUsMsrp:product.retail_price_cents!==null,enriched:Number(enriched??0)};
}

export async function syncStockXScheduled(client:ReturnType<typeof admin>){
  const first=await syncStockX(client);
  if((stockXRequestBudget()??0)>30&&first.mayRequestMore){
    await new Promise(resolve=>setTimeout(resolve,250));
    const extra=await syncStockX(client);
    return {...first,extra};
  }
  return first;
}

export async function syncStockXBackfill(client:ReturnType<typeof admin>){
  const attempts:Awaited<ReturnType<typeof syncStockX>>[]=[];
  let stop='chunk-complete';
  for(let index=0;index<4;index++){
    if(index)await new Promise(resolve=>setTimeout(resolve,250));
    try{
      const result=await syncStockX(client,new Date(),true);
      attempts.push(result);
      if(result.status!=='ok'&&result.status!=='no-exact-match'){stop=result.status;break;}
      // Keep a buffer in BOTH the local rolling ledger and the provider's
      // currently reported allowance (which includes other clients' traffic).
      if(result.remaining==null){stop='provider-allowance-unknown';break;}
      if(result.remaining<=providerBufferFor(stockXRequestBudget()??0)){stop='provider-buffer-reached';break;}
      if(!result.mayRequestMore){stop='provider-free-quota-unverified';break;}
    }catch{
      stop='provider-or-storage-error';
      break;
    }
  }
  return {stop,attempts};
}
