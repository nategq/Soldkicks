import type {admin} from '@/lib/server';
import {fetchStockXPage} from './dropwatch-stockx-client';
import {stockXPhotosLicensed,rapidApiCredentialVerified} from './dropwatch-photo-rights';

const rotation=['Jordan','Nike','adidas','Reebok','New Balance','ASICS','Gucci'];
const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
export async function syncStockX(client:ReturnType<typeof admin>,now=new Date(),oneOff=false){
  const apiKey=process.env.RAPIDAPI_KEY?.trim();
  if(!apiKey||(!oneOff&&!rapidApiCredentialVerified()))return {status:'off'};
  const max=oneOff?30:Number(process.env.DROPWATCH_STOCKX_REQUEST_BUDGET);
  if(!Number.isInteger(max)||max<1||max>30)return {status:'budget-not-configured'};
  const {data:claims,error}=await (oneOff?client.rpc('dropwatch_claim_stockx_manual'):
    client.rpc('dropwatch_claim_stockx_calls',{day_requested:day.format(now),max_requests:max}))
    .abortSignal(AbortSignal.timeout(4000));
  if(error)throw error;
  const sequence=(claims??[]) as number[];
  let cached=0;
  let pages=0;
  let received=0;
  let errors=0;
  const licensed=!oneOff&&stockXPhotosLicensed();
  for(const claim of sequence){
    const index=claim-1;
    const brand=rotation[index%rotation.length];
    const page=1+Math.floor(index/rotation.length)%5;
    try{
      const result=await fetchStockXPage({apiKey,brand,page});
      pages++;
      received+=result.received;
      const bySku=new Map(result.products.map(row=>{
        const key=row.style_code_sku?.toUpperCase().replace(/[^A-Z0-9]/g,'')??'STOCKX:'+row.provider_key;
        return [key,{
          brand_key:row.brand.trim().toLowerCase(),style_key:key,
          model_key:row.model_name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim(),
          product:{...row,image_url:licensed?row.image_url:null},last_seen:now.toISOString(),
        }] as const;
      }));
      const rows=[...bySku.values()];
      if(rows.length){
        const {error:saveError}=await client.from('dropwatch_stockx_catalog').upsert(rows)
          .abortSignal(AbortSignal.timeout(4500));
        if(saveError)throw saveError;
        cached+=rows.length;
      }
      if(result.remaining===0)break;
    }catch{errors++;break;}
  }
  const {data:promoted,error:promoteError}=await client.rpc('dropwatch_promote_stockx_releases').abortSignal(AbortSignal.timeout(4000));
  if(promoteError)throw promoteError;
  const {data:enriched,error:enrichError}=await client.rpc('dropwatch_enrich_stockx').abortSignal(AbortSignal.timeout(4000));
  if(enrichError)throw enrichError;
  return {status:errors?'partial':'ok',pages,received,cached,promoted:Number(promoted??0),enriched:Number(enriched??0)};
}
