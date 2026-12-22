import type {admin} from '@/lib/server';
import {calendarBrands,dropwatchUpcomingWindow} from './dropwatch-calendar';
import {rapidApiPhotosLicensed,rapidApiCredentialVerified} from './dropwatch-photo-rights';
import {fetchRapidApiPage,type RapidApiRelease} from './dropwatch-rapidapi-client';

// Keep the existing vendor rotation; new brand calendars use reviewed first-party release facts.
const providerBuffer=4;
const tg4MinReservation=12;
const tg4MaxRequests=38;

export function tg4RequestBudget(env:Record<string,string|undefined>=process.env){
  const raw=env.RAPIDAPI_MONTHLY_REQUEST_BUDGET?.trim();
  if(!raw||!/^\d{1,2}$/.test(raw))return null;
  const budget=Number(raw);
  return budget>=tg4MinReservation&&budget<=tg4MaxRequests?budget:null;
}
const tg4Brands=calendarBrands.filter(brand=>['jordan','nike','reebok','adidas','new-balance','asics'].includes(brand.slug));

export async function syncSneakerDb(client:ReturnType<typeof admin>,now=new Date()){
  const apiKey=process.env.RAPIDAPI_KEY?.trim();
  if(!apiKey||!rapidApiCredentialVerified())return {status:'off'};
  // A free headline price is not confirmation of an overage hard stop.
  if(process.env.DROPWATCH_TG4_FREE_HARD_CAP_VERIFIED!=='verified')return {status:'provider-cap-unverified'};
  const {start:today,end:upcomingEnd}=dropwatchUpcomingWindow(now);
  const budget=tg4RequestBudget();
  if(budget===null)return {status:'budget-not-configured'};
  const {data:claim,error:claimError}=await client.rpc('dropwatch_claim_sneakerdb_run',{day_requested:today,max_requests:budget})
    .abortSignal(AbortSignal.timeout(4000));
  if(claimError)throw claimError;
  if(!claim)return {status:'already-ran-or-budget-reached'};
  const rows=new Map<string,RapidApiRelease>();
  let errors=0;
  let pages=0;
  const incompleteBrands:string[]=[];
  const add=(products:RapidApiRelease[])=>{
    for(const row of products){
      const key=row.brand.toLowerCase()+'|'+row.style_code_sku;
      if(!rows.has(key))rows.set(key,row);
    }
  };
  // A fixed maximum of twelve calls per day, inside the rolling 38-call ceiling.
  // Only fetch the earliest upcoming pages, accepting all genuine dates in
  // those pages. Skip page 2 unless indicated and never exceed the existing
  // reservation. Jordan remains first in the existing rotation.
  let nextStart=Date.now();
  let stopUpstream=false;
  const page=async (range:Parameters<typeof fetchRapidApiPage>[0])=>{
    const start=Math.max(Date.now(),nextStart);
    nextStart=start+250;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,start-Date.now())));
    if(stopUpstream)throw new Error('Provider allowance is low or unavailable');
    try{
      const result=await fetchRapidApiPage(range);
      if(result.remaining===null||result.remaining<=providerBuffer)stopUpstream=true;
      return result;
    }catch(error){
      if(error instanceof Error&&/HTTP (401|403|429)\b/.test(error.message))stopUpstream=true;
      throw error;
    }
  };
  // Serialize calls: the current response controls whether another request is
  // safe. Launching two parallel brand queries could spend the buffer first.
  for(const brand of tg4Brands){
    if(stopUpstream){incompleteBrands.push(brand.label);continue;}
    const range={apiKey,brand:brand.label,start:today,end:upcomingEnd};
    try{
      const first=await page({...range,page:1});
      add(first.products);
      pages++;
      if(first.hasMore){
        if(stopUpstream)incompleteBrands.push(brand.label);
        else{
          const second=await page({...range,page:2});
          add(second.products);
          pages++;
          if(second.hasMore)incompleteBrands.push(brand.label);
        }
      }
    }catch{errors++;incompleteBrands.push(brand.label);}
  }
  const authorized=rapidApiPhotosLicensed();
  const list=[...rows.values()].map(row=>authorized?row:{...row,image_url:null});
  const batches=Array.from({length:Math.ceil(list.length/250)},(_,i)=>list.slice(i*250,(i+1)*250));
  const written=await Promise.all(batches.map(async payload=>{
    const {data,error:importError}=await client.rpc('dropwatch_import_sneakerdb',{payload})
      .abortSignal(AbortSignal.timeout(4000));
    if(importError)throw importError;
    return Number(data??0);
  }));
  const imported=written.reduce((sum,count)=>sum+count,0);
  return {status:errors?(pages?'partial':'upstream-unavailable'):incompleteBrands.length?'partial':'ok',pages,errors,imported,incompleteBrands};
}
