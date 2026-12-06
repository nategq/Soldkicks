import type {SupabaseClient} from '@supabase/supabase-js';
import {configured,db} from '@/lib/server';
import {rapidApiPhotosLicensed,licensedRssPublishers,stockXPhotosLicensed} from './dropwatch-photo-rights';
import {calendarDateRange,dropwatchRecentArchiveStart,easternCalendarDay,homepageRecentStart,homepageReleaseHasLaunched,sharedReleaseSizing,type CalendarBrand} from './dropwatch-calendar';

export type PublicDrop={
  id:string; brand:string; model_name:string; colorway:string|null; style_code_sku:string;
  release_date:string|null; release_at:string|null; status:'confirmed'|'rumored';
  image_path:string|null; image_url?:string|null; stockx_image_url?:string|null; sneakerdb_image_url?:string|null; rss_auto_image_url?:string|null; rss_auto_publisher?:string|null; retail_price_cents:number|null; source_url:string|null;
  featured:boolean; release_changed_at:string|null;
};
export type DisplayDrop=PublicDrop&{imageUrl:string|null; rssPhotoUrl:string|null};
const photoColumns='image_url,sneakerdb_image_url,rss_auto_image_url,rss_auto_publisher,stockx_image_url';
const columns='id,brand,model_name,colorway,style_code_sku,release_date,release_at,status,image_path,retail_price_cents,source_url,featured,release_changed_at';
const dateOnlyFormat=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'long'});
const timedFormat=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});

export function formatLaunch(drop:Pick<PublicDrop,'release_at'|'release_date'|'status'>){
  if(drop.release_at&&drop.status==='confirmed')return timedFormat.format(new Date(drop.release_at));
  return drop.release_date?dateOnlyFormat.format(new Date(drop.release_date)):'Date to be announced';
}

export function releaseSource(value:string|null){
  if(!value)return null;
  try {
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  } catch {return null;}
}

function asDisplayDrop(client:SupabaseClient,drop:PublicDrop):DisplayDrop{
  // The private uploader assigns these relative paths. Never fetch external images here.
  const segments=drop.image_path?.split('/');
  const safePath=Boolean(segments?.length&&segments.every(part=>/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(part)));
  const imageUrl=drop.image_path&&safePath?client.storage.from('dropwatch-images').getPublicUrl(drop.image_path).data.publicUrl:null;
  const hasExternalPhoto=Boolean(drop.image_url||(drop.stockx_image_url&&stockXPhotosLicensed())||(drop.sneakerdb_image_url&&rapidApiPhotosLicensed())||
    (drop.rss_auto_image_url&&drop.rss_auto_publisher&&licensedRssPublishers().includes(drop.rss_auto_publisher)));
  const rssPhotoUrl=hasExternalPhoto?'/api/dropwatch/photo/'+drop.id:null;
  return {...drop,imageUrl,rssPhotoUrl};
}

async function withOptionalPhoto<T extends {error:{code?:string}|null}>(query:(fields:string)=>PromiseLike<T>){
  const result=await query(columns+','+photoColumns);
  // Allow existing rows to render on previews before the additive migration.
  const missing=(r:T)=>r.error?.code==='42703'||r.error?.code==='PGRST204';
  if(!missing(result))return result;
  const previous=await query(columns+',image_url');
  return missing(previous)?await query(columns):previous;
}

export async function listPublicDrops({past=false,featuredFirst=false,offset=0,limit=48,brandKey='',includeRecentReleases=false,now=new Date()}={}){
  if(!configured())return {drops:[],error:false,more:false};
  try {
    const client=await db();
    const date=easternCalendarDay(now);
    const iso=now.toISOString();
    const dates=past
      ? 'release_at.lte.'+iso+',and(release_at.is.null,release_date.lt.'+date+')'
      : (includeRecentReleases?'release_date.gte.'+homepageRecentStart(now)+',':'')+'release_at.gt.'+iso+',and(release_at.is.null,or(release_date.gte.'+date+',release_date.is.null))';
    const {data,error}=await withOptionalPhoto(fields=>{
      const query=client.from('releases').select(fields).eq('published',true).or(dates);
      if(brandKey)query.eq('brand_key',brandKey);
      if(featuredFirst)query.order('featured',{ascending:false});
      return query.order('release_date',{ascending:!past,nullsFirst:false})
        .order('release_at',{ascending:!past,nullsFirst:false}).order('id')
        .range(offset,offset+limit).abortSignal(AbortSignal.timeout(3000));
    });
    if(error)throw error;
    const rows=(data??[]) as unknown as PublicDrop[];
    return {drops:rows.slice(0,limit).map(drop=>asDisplayDrop(client,drop)),error:false,more:rows.length>limit};
  }catch(error){
    console.error('DropWatch calendar lookup failed',error);
    return {drops:[],error:true,more:false};
  }
}

// Page through published releases including candidates to fill quiet brands
// or truncating the homepage by month or by the number of approved photos.
export async function listHomepageDrops(now:Date){
  const pageSize=100;
  const drops:DisplayDrop[]=[];
  for(let offset=0;;offset+=pageSize){
    const page=await listPublicDrops({includeRecentReleases:true,offset,limit:pageSize,now});
    if(page.error)return {drops,error:true};
    drops.push(...page.drops);
    if(!page.more)return {drops,error:false};
  }
}

export async function findPublicDrop(client:SupabaseClient,id:string){
  if(!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id))return null;
  const {data,error}=await withOptionalPhoto(fields=>client.from('releases').select(fields).eq('id',id).eq('published',true)
    .abortSignal(AbortSignal.timeout(4000)).maybeSingle());
  if(error)throw error;
  return data?asDisplayDrop(client,data as unknown as PublicDrop):null;
}

export async function listBrandCalendar(brand:CalendarBrand,year:number,month:number,offset:number,limit:number,excludeId?:string){
  if(!configured())return {drops:[],error:false,more:false};
  try {
    const client=await db();
    const {start,end}=calendarDateRange(year,month);
    const {data,error}=await withOptionalPhoto(fields=>{
      const query=client.from('releases').select(fields).eq('published',true)
        .eq('brand_key',brand.key).gte('release_date',start).lt('release_date',end);
      if(excludeId)query.neq('id',excludeId);
      return query.order('release_date').order('release_at',{nullsFirst:false}).order('id')
        .range(offset,offset+limit).abortSignal(AbortSignal.timeout(4000));
    });
    if(error)throw error;
    const rows=(data??[]) as unknown as PublicDrop[];
    return {drops:rows.slice(0,limit).map(drop=>asDisplayDrop(client,drop)),error:false,more:rows.length>limit};
  }catch(error){
    console.error('DropWatch brand calendar lookup failed',error);
    return {drops:[],error:true,more:false};
  }
}

export async function findPublicReleaseSizing(client:SupabaseClient,drop:PublicDrop){
  if(!drop.release_date||!drop.colorway||drop.retail_price_cents===null)return null;
  const {data,error}=await client.from('releases')
    .select('id,brand,model_name,colorway,style_code_sku,release_date,release_at,retail_price_cents')
    .eq('published',true).eq('brand',drop.brand).eq('release_date',drop.release_date)
    .eq('retail_price_cents',drop.retail_price_cents).order('id').limit(80).abortSignal(AbortSignal.timeout(3000));
  if(error)throw error;
  const pair=sharedReleaseSizing(drop,data??[]);
  return pair&&(drop.id===pair.mens.id||drop.id===pair.womens.id)?pair:null;
}

export async function listForwardCalendar({brand,year,month,offset,limit,excludeId,now=new Date(),includeRecentArchive=false}:{
  brand?:CalendarBrand;year:number;month:number;offset:number;limit:number;excludeId?:string;now?:Date;includeRecentArchive?:boolean;
}){
  if(!configured())return {drops:[],error:false,more:false};
  try {
    const client=await db();
    const {start,end}=calendarDateRange(year,month);
    const today=easternCalendarDay(now);
    const firstAllowed=includeRecentArchive?dropwatchRecentArchiveStart(now):today;
    const {data,error}=await withOptionalPhoto(fields=>{
      const query=client.from('releases').select(fields).eq('published',true)
        .gte('release_date',start>firstAllowed?start:firstAllowed).lt('release_date',end).or(forwardPhotoPredicate(fields));
      query.or(calendarTimingPredicate(now,today,includeRecentArchive));
      if(brand)query.eq('brand_key',brand.key);
      if(excludeId)query.neq('id',excludeId);
      return query.order('release_date').order('release_at',{nullsFirst:false}).order('id')
        .range(offset,offset+limit).abortSignal(AbortSignal.timeout(4000));
    });
    if(error)throw error;
    const rows=(data??[]) as unknown as PublicDrop[];
    return {drops:rows.slice(0,limit).map(drop=>asDisplayDrop(client,drop)).filter(drop=>drop.imageUrl||drop.rssPhotoUrl),
      error:false,more:rows.length>limit};
  }catch(error){
    console.error('DropWatch upcoming calendar lookup failed',error);
    return {drops:[],error:true,more:false};
  }
}


function calendarTimingPredicate(now:Date,today:string,includeRecentArchive:boolean){
  const upcoming='release_at.gt.'+now.toISOString()+',and(release_at.is.null,release_date.gte.'+today+')';
  // Old rumors are not promoted to released cards. Current-date date-only
  // entries remain upcoming until Eastern midnight; exact future times stay active.
  return upcoming+(includeRecentArchive?',status.eq.confirmed':'');
}

function forwardPhotoPredicate(fields:string){
  const fieldNames=new Set(fields.split(','));
  const photos=['image_path.not.is.null'];
  if(fieldNames.has('image_url'))photos.push('image_url.not.is.null');
  if(fieldNames.has('stockx_image_url')&&stockXPhotosLicensed())photos.push('stockx_image_url.not.is.null');
  if(fieldNames.has('sneakerdb_image_url')&&rapidApiPhotosLicensed())photos.push('sneakerdb_image_url.not.is.null');
  const publishers=licensedRssPublishers();
  if(fieldNames.has('rss_auto_image_url')&&fieldNames.has('rss_auto_publisher')){
    for(const publisher of publishers){
      const safe=publisher.replace(/["\\]/g,'\\$&');
      photos.push('and(rss_auto_image_url.not.is.null,rss_auto_publisher.eq."'+safe+'")');
    }
  }
  return photos.join(',');
}

// Only read the approved release cache. Calendar browsing never calls a paid provider.
export async function listForwardCalendarMonths(brand:CalendarBrand|undefined,now:Date,includeRecentArchive=false){
  const months=new Set<string>();
  const upcomingMonths=new Set<string>();
  if(!configured())return {months,upcomingMonths};
  const client=await db();
  const today=easternCalendarDay(now);
  const firstAllowed=includeRecentArchive?dropwatchRecentArchiveStart(now):today;
  const pageSize=400;
  for(let offset=0;;offset+=pageSize){
    const {data,error}=await withOptionalPhoto(fields=>{
      const query=client.from('releases').select(fields)
        .eq('published',true).gte('release_date',firstAllowed).or(forwardPhotoPredicate(fields));
      query.or(calendarTimingPredicate(now,today,includeRecentArchive));
      if(brand)query.eq('brand_key',brand.key);
      return query.order('release_date').order('id').range(offset,offset+pageSize-1).abortSignal(AbortSignal.timeout(4000));
    });
    if(error)throw error;
    const rows=(data??[]) as unknown as PublicDrop[];
    for(const row of rows){
      const {imageUrl,rssPhotoUrl}=asDisplayDrop(client,row);
      if(row.release_date&&(imageUrl||rssPhotoUrl)){
        const month=row.release_date.slice(0,7);
        months.add(month);
        if(!homepageReleaseHasLaunched(row,now))upcomingMonths.add(month);
      }
    }
    if(rows.length<pageSize)return {months,upcomingMonths};
  }
}
