import type { admin } from '@/lib/server';
import { dropwatchUpcomingWindow } from './dropwatch-calendar';

const endpoint='https://api.kicks.dev/v3/stockx/products';
const maxBytes=128_000;
const maxUsage=960;

function object(x:unknown):Record<string,unknown>|null{
  return x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null;
}
const clean=(x:unknown,max:number)=>typeof x==='string'&&!/[\u0000-\u001f\u007f]/.test(x)&&x.trim().length<=max?x.trim():'';
const comparison=(x:string)=>x.trim().toUpperCase();
type Lookup={release_id:string;brand:string;sku:string};
export function kicksDbDiscoveryFact(document:unknown,target:Lookup){
  const rows=object(document)?.data;
  if(!Array.isArray(rows)||rows.length>20)return null;
  const matches=rows.map(object).filter(row=>row&&comparison(clean(row.sku,64))===comparison(target.sku)&&comparison(clean(row.brand,40))===comparison(target.brand));
  if(matches.length!==1)return null;
  const row=matches[0]!;
  const title=clean(row.title,160), slug=clean(row.slug,160), colorway=clean(row.colorway,160);
  if(!title||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))return null;
  return {release_id:target.release_id,sku:target.sku,title,colorway,source_url:'https://stockx.com/'+slug};
}
async function readJson(response:Response){
  if(!response.body)return null;
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let size=0,body='';
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      if((size+=value.byteLength)>maxBytes){await reader.cancel();return null;}
      body+=decoder.decode(value,{stream:true});
    }
    try{return JSON.parse(body+decoder.decode()) as unknown;}catch{return null;}
  }finally{reader.releaseLock();}
}

export async function syncKicksDbDiscovery(client:ReturnType<typeof admin>,now=new Date()){
  // Never use RapidAPI keys, paid account credentials, or a trial as a fallback.
  const key=process.env.DROPWATCH_KICKSDB_FREE_KEY?.trim();
  if(process.env.DROPWATCH_KICKSDB_FREE_HARD_CAP_VERIFIED!=='verified'||!key||!/^KICKS-[A-Za-z0-9-]{12,100}$/.test(key))return {status:'off'};
  const {start,end}=dropwatchUpcomingWindow(now);
  const month=now.toISOString().slice(0,7);
  const {data,error}=await client.rpc('dropwatch_claim_kicksdb_discovery',{day_requested:start,end_requested:end,utc_month:month}).abortSignal(AbortSignal.timeout(4000));
  if(error)throw error;
  const record=object(Array.isArray(data)?data[0]:data);
  if(!record)return {status:'no-claim'};
  const target={release_id:clean(record.release_id,36),brand:clean(record.brand,40),sku:clean(record.sku,64)};
  if(!/^[a-f0-9-]{36}$/i.test(target.release_id)||!target.brand||!/^[A-Z0-9][A-Z0-9 ._/-]{2,63}$/.test(target.sku))return {status:'invalid-claim'};
  const url=new URL(endpoint);
  url.searchParams.set('query',target.sku);
  const response=await fetch(url,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
  const quota=response.headers.get('x-quota-current');
  // A missing usage observation blocks future runs. No raw response or credentials are persisted.
  const usage=response.ok&&quota!==null&&/^\d{1,6}$/.test(quota)?Number(quota):null;
  const fact=response.ok&&usage!==null&&usage<maxUsage?kicksDbDiscoveryFact(await readJson(response),target):null;
  if(!response.bodyUsed)await response.body?.cancel();
  const {error:writeError}=await client.rpc('dropwatch_finish_kicksdb_discovery',{day_requested:start,claimed_release:target.release_id,requests_used:usage,fact}).abortSignal(AbortSignal.timeout(4000));
  if(writeError)throw writeError;
  return {status:usage===null||usage>=maxUsage?'provider-hold':fact?'cached':'no-exact-match'};
}
