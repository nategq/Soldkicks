import type {admin} from '@/lib/server';
import {calendarBrands,calendarDateRange} from './dropwatch-calendar';
import {kicksDbPhotosLicensed} from './dropwatch-photo-rights';
import {fetchKicksDbPage,type KicksDbRelease} from './dropwatch-kicksdb-client';

const ISO_DAY=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const MAX_MONTH_PAGES=10;
const UPCOMING_DAYS=50;
type Progress={key:string;year:number;month:number;page:number};

export async function syncKicksDb(client:ReturnType<typeof admin>,now=new Date()){
  const apiKey=process.env.KICKSDB_API_KEY?.trim();
  if(!apiKey)return {status:'off'};
  const today=ISO_DAY.format(now);
  const year=Number(today.slice(0,4));
  const upcomingEnd=new Date(Date.parse(today)+UPCOMING_DAYS*86400000).toISOString().slice(0,10);
  const {data:claim,error:claimError}=await client.from('dropwatch_kicksdb_progress').update({run_date:today})
    .eq('key','run').or('run_date.is.null,run_date.lt.'+today).select('key').maybeSingle().abortSignal(AbortSignal.timeout(4000));
  if(claimError)throw claimError;
  if(!claim)return {status:'already-ran'};
  const {data,error}=await client.from('dropwatch_kicksdb_progress').select('key,year,month,page').neq('key','run')
    .abortSignal(AbortSignal.timeout(4000));
  if(error)throw error;
  const cursors=new Map(((data??[]) as Progress[]).map(state=>[state.key,state]));
  const rows=new Map<string,KicksDbRelease>();
  const updates:Progress[]=[];
  let errors=0;
  let pages=0;
  const add=(products:KicksDbRelease[])=>{
    for(const row of products){
      const key=row.brand.toLowerCase()+'|'+row.style_code_sku;
      if(!rows.has(key))rows.set(key,row);
    }
  };
  // A fixed maximum of twelve Standard calls per day (372 in a 31-day month).
  // First fetch upcoming launches, then rotate through dated months and result pages.
  // Jordan is first in calendarBrands; process two brands at a time to bound concurrency.
  for(let i=0;i<calendarBrands.length;i+=2){
    await Promise.all(calendarBrands.slice(i,i+2).map(async brand=>{
      const old=cursors.get(brand.slug);
      const active:Progress=old&&old.year>=year&&old.year<=year+1
        ?old:{key:brand.slug,year,month:1,page:1};
      const period=calendarDateRange(active.year,active.month);
      const windows=await Promise.allSettled([
        fetchKicksDbPage({apiKey,brand:brand.label,start:today,end:upcomingEnd,page:1}),
        fetchKicksDbPage({apiKey,brand:brand.label,start:period.start,end:period.end,page:active.page}),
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
  const authorized=kicksDbPhotosLicensed();
  const list=[...rows.values()].map(row=>authorized?row:{...row,image_url:null});
  const batches=Array.from({length:Math.ceil(list.length/250)},(_,i)=>list.slice(i*250,(i+1)*250));
  const written=await Promise.all(batches.map(async payload=>{
    const {data,error:importError}=await client.rpc('dropwatch_import_kicksdb',{payload})
      .abortSignal(AbortSignal.timeout(4000));
    if(importError)throw importError;
    return Number(data??0);
  }));
  const imported=written.reduce((sum,count)=>sum+count,0);
  if(updates.length){
    const {error:writeError}=await client.from('dropwatch_kicksdb_progress').upsert(updates).abortSignal(AbortSignal.timeout(4000));
    if(writeError)throw writeError;
  }
  return {status:errors?(pages?'partial':'upstream-unavailable'):'ok',pages,errors,imported};
}
