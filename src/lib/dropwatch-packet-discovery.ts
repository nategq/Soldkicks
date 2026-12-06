import type {admin} from '@/lib/server';
import {dropwatchUpcomingWindow} from './dropwatch-calendar';

type Target={releaseId:string;brand:string;sku:string};
const origin='https://api.pckt.sh';
const maxBytes=512_000;
const eastern=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const object=(x:unknown)=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null;
const text=(x:unknown,max:number)=>typeof x==='string'&&!/[\u0000-\u001f\u007f]/.test(x)&&x.trim().length<=max?x.trim():'';
const slug=(x:unknown)=>{const s=text(x,160);return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s)?s:'';};
const skuPattern=/^[A-Z0-9][A-Z0-9 ._/-]{2,63}$/;
const datePattern=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
export function packetSnkrsFacts(document:unknown,now:Date){
  const items=object(object(document)?.response)?.items;
  if(!Array.isArray(items)||items.length>250)return null;
  const {start,end}=dropwatchUpcomingWindow(now), seen=new Map();
  for(const input of items){
    const row=object(input);
    if(!row||row.type!=='product-card'||row.restricted!==false)continue;
    const title=text(row.title,160),handle=slug(row.seo_slug),raw=text(row.effective_start_sell_date,36);
    if(!title||!handle||!datePattern.test(raw))continue;
    const time=new Date(raw);
    if(!Number.isFinite(time.valueOf())||time<=now)continue;
    const releaseDate=eastern.format(time);
    if(releaseDate<start||releaseDate>=end)continue;
    const releasesAt=time.toISOString();
    // A duplicate exact launch is redundant; a different launch time is separate evidence.
    seen.set(handle+'|'+releasesAt,{title,slug:handle,release_date:releaseDate,release_at:releasesAt});
  }
  return [...seen.values()].sort((a,b)=>a.release_at.localeCompare(b.release_at)).slice(0,32);
}
export function packetCachedFacts(document:unknown,target:Target){
  const entries=object(document)?.response;
  if(!Array.isArray(entries)||entries.length>100)return null;
  const matches=entries.map(object).filter(row=>row?.product_type==='sneakers'
    &&text(row.sku,64).toUpperCase()===target.sku&&text(row.brand,40).toLowerCase()===target.brand.toLowerCase());
  if(matches.length!==1)return [];
  const match=matches[0],title=text(match?.title,160),handle=slug(match?.slug),model=text(match?.model,120);
  // Never store asking price as MSRP, affiliate links, images, or raw metadata.
  return title&&handle?[{sku:target.sku,brand:target.brand,title,slug:handle,model}]:[];
}
async function boundedJson(response:Response){
  if(!response.body)return null;
  const reader=response.body.getReader(), decoder=new TextDecoder();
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
export async function syncPacketDiscovery(client:ReturnType<typeof admin>,now=new Date()){
  const key=process.env.DROPWATCH_PACKET_FREE_KEY?.trim();
  if(process.env.DROPWATCH_PACKET_FREE_HARD_CAP_VERIFIED!=='verified'
    ||process.env.DROPWATCH_PACKET_SOURCE_USE_VERIFIED!=='verified'
    ||!key||!/^pkt_[A-Za-z0-9_-]{8,140}$/.test(key))return {status:'off'};
  const {start,end}=dropwatchUpcomingWindow(now);
  const {data,error}=await client.rpc('dropwatch_claim_packet_discovery',{day_requested:start,end_requested:end}).abortSignal(AbortSignal.timeout(4000));
  if(error)throw error;
  const claim=object(Array.isArray(data)?data[0]:data);
  if(!claim)return {status:'no-claim'};
  const lane=claim.lane, target={releaseId:text(claim.release_id,36),brand:text(claim.brand,40),sku:text(claim.sku,64)};
  if(lane!=='snkrs'&&(lane!=='cached-stockx'||!/^[a-f0-9-]{36}$/i.test(target.releaseId)||!target.brand||!skuPattern.test(target.sku)))return {status:'invalid-claim'};
  const url=new URL(lane==='snkrs'?'/v1/snkrs/upcoming':'/v1/catalog/stockx/search',origin);
  if(lane==='snkrs'){
    url.searchParams.set('country','US');
    url.searchParams.set('locale','en');
  }else{
    url.searchParams.set('market','US');
    url.searchParams.set('query',target.sku);
    url.searchParams.set('page','1');
  }
  const response=await fetch(url,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(5000)});
  const document=response.ok?await boundedJson(response):null;
  if(!response.bodyUsed)await response.body?.cancel();
  // An unexpected status or schema persists a manual-review hold. There are no retries.
  const facts=lane==='snkrs'?packetSnkrsFacts(document,now):packetCachedFacts(document,target);
  const {error:writeError}=await client.rpc('dropwatch_finish_packet_discovery',{day_requested:start,lane_name:lane,facts})
    .abortSignal(AbortSignal.timeout(4000));
  if(writeError)throw writeError;
  return facts===null?{status:'provider-hold'}:{status:'cached',lane,count:facts.length};
}
