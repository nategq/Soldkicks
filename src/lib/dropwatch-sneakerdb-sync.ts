import type {admin} from '@/lib/server';
import {calendarBrands,calendarDateRange} from './dropwatch-calendar';
import {rapidApiPhotosLicensed,rapidApiCredentialVerified} from './dropwatch-photo-rights';
import {fetchRapidApiPage,type RapidApiRelease} from './dropwatch-rapidapi-client';

const ISO_DAY=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const MAX_MONTH_PAGES=10;
const UPCOMING_DAYS=50;
// Keep the existing vendor rotation; new brand calendars use reviewed first-party release facts.
const tg4Brands=calendarBrands.filter(brand=>['jordan','nike','reebok','adidas','new-balance','asics'].includes(brand.slug));
type Progress={key:string;year:number;month:number;page:number};

export async function syncSneakerDb(client:ReturnType<typeof admin>,now=new Date()){
  const apiKey=process.env.RAPIDAPI_KEY?.trim();
  if(!apiKey||!rapidApiCredentialVerified())return {status:'off'};
  const today=ISO_DAY.format(now);
  const year=Number(today.slice(0,4));
  const upcomingEnd=new Date(Date.parse(today)+UPCOMING_DAYS*86400000).toISOString().slice(0,10);
  const budget=Number(process.env.RAPIDAPI_MONTHLY_REQUEST_BUDGET);
  if(!Number.isInteger(budget)||budget<12||budget>372)return {status:'budget-not-configured'};
  const {data:claim,error:claimError}=await client.rpc('dropwatch_claim_sneakerdb_run',{day_requested:today,max_requests:budget})
    .abortSignal(AbortSignal.timeout(4000));
  if(claimError)throw claimError;
  if(!claim)return {status:'already-ran-or-budget-reached'};
  const {data,error}=await client.from('dropwatch_sneakerdb_progress').select('key,year,month,page').neq('key','run')
    .abortSignal(AbortSignal.timeout(4000));
  if(error)throw error;
  const cursors=new Map(((data??[]) as Progress[]).map(state=>[state.key,state]));
  const rows=new Map<string,RapidApiRelease>();
  const updates:Progress[]=[];
  let errors=0;
  let pages=0;
  const add=(products:RapidApiRelease[])=>{
    for(const row of products){
      const key=row.brand.toLowerCase()+'|'+row.style_code_sku;
      if(!rows.has(key))rows.set(key,row);
    }
  };
  // A fixed maximum of twelve calls per day (372 in a 31-day month).
  // First fetch upcoming launches, then rotate through dated months and result pages.
  // Jordan is first in calendarBrands; process two brands at a time to bound concurrency.
  let nextStart=Date.now();
  let stopUpstream=false;
  const page=async (range:Parameters<typeof fetchRapidApiPage>[0])=>{
    const start=Math.max(Date.now(),nextStart);
    nextStart=start+250;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,start-Date.now())));
    if(stopUpstream)throw new Error('Provider allowance is low or unavailable');
    try{
      const result=await fetchRapidApiPage(range);
      if(result.remaining!==null&&result.remaining<4)stopUpstream=true;
      return result;
    }catch(error){
      if(error instanceof Error&&/HTTP (401|403|429)\b/.test(error.message))stopUpstream=true;
      throw error;
    }
  };
  for(let i=0;i<tg4Brands.length&&!stopUpstream;i+=2){
    await Promise.all(tg4Brands.slice(i,i+2).map(async brand=>{
      const old=cursors.get(brand.slug);
      const active:Progress=old&&old.year>=year&&old.year<=year+1
        ?old:{key:brand.slug,year,month:1,page:1};
      const period=calendarDateRange(active.year,active.month);
      const windows=await Promise.allSettled([
        page({apiKey,brand:brand.label,start:today,end:upcomingEnd,page:1}),
        page({apiKey,brand:brand.label,start:period.start,end:period.end,page:active.page}),
      ]);
      for(const window of windows){
        if(window.status==='fulfilled'){add(window.value.products);pages++;}
        else errors++;
      }
      const monthly=windows[1];
      if(monthly.status!=='fulfilled')return;
      if(monthly.value.hasMore&&active.page<MAX_MONTH_PAGES){
        updates.push({...active,page:active.page+1});
      }else{
        const rollover=active.month===12;
        updates.push({key:active.key,year:rollover?(active.year===year?year+1:year):active.year,
          month:rollover?1:active.month+1,page:1});
      }
    }));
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
  if(updates.length){
    const {error:writeError}=await client.from('dropwatch_sneakerdb_progress').upsert(updates).abortSignal(AbortSignal.timeout(4000));
    if(writeError)throw writeError;
  }
  return {status:errors?(pages?'partial':'upstream-unavailable'):'ok',pages,errors,imported};
}
