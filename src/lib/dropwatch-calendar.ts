export const calendarBrands=[
  {slug:'jordan',label:'Jordan',key:'jordan',host:'nike.com',official:'https://www.nike.com/launch/'},
  {slug:'nike',label:'Nike',key:'nike',host:'nike.com',official:'https://www.nike.com/launch/'},
  {slug:'reebok',label:'Reebok',key:'reebok',host:'reebok.com',official:'https://www.reebok.com/pages/coming-soon'},
  {slug:'adidas',label:'Adidas',key:'adidas',host:'adidas.com',official:'https://www.adidas.com/us/release-dates'},
  {slug:'new-balance',label:'New Balance',key:'new balance',host:'newbalance.com',official:'https://www.newbalance.com/nb-launches/'},
  {slug:'asics',label:'ASICS',key:'asics',host:'asics.com',official:'https://www.asics.com/us/en-us/releases/'},
  {slug:'puma',label:'PUMA',key:'puma',host:'us.puma.com',official:'https://us.puma.com/us/en/launch-calendar'},
  {slug:'timberland',label:'Timberland',key:'timberland',host:'timberland.com',official:'https://www.timberland.com/en-us/releases'},
  {slug:'gucci',label:'Gucci',key:'gucci',host:'gucci.com',official:'https://www.gucci.com/us/en/'},
] as const;
export type CalendarBrand=typeof calendarBrands[number];

export function calendarBrandBySlug(slug:string){
  return calendarBrands.find(brand=>brand.slug===slug);
}
export function calendarBrandForName(name:string){
  const key=name.trim().toLowerCase();
  return calendarBrands.find(brand=>brand.key===key);
}

export function officialBrandRelease(drop:{brand:string;source_url:string|null}){
  const brand=calendarBrandForName(drop.brand);
  if(!brand)return null;
  if(drop.source_url){
    try {
      const url=new URL(drop.source_url);
      if(url.protocol==='https:'&&!url.port&&!url.username&&!url.password
        &&(url.hostname===brand.host||url.hostname==='www.'+brand.host||(brand.host==='nike.com'&&url.hostname==='about.nike.com')))return {url:url.href,exact:true};
    } catch {/* Use the known brand launch calendar. */}
  }
  return {url:brand.official,exact:false};
}

export const months=[
  'January','February','March','April','May','June','July','August','September','October','November','December',
] as const;
export const minCalendarYear=2000;
export const maxCalendarYear=2099;
export function calendarYear(now=new Date()){
  return Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric'}).format(now));
}

export function calendarFilters(params:{year?:string|string[];month?:string|string[];page?:string|string[]},fallbackYear=calendarYear()){
  const y=typeof params.year==='string'&&/^\d{4}$/.test(params.year)?Number(params.year):fallbackYear;
  const year=y>=minCalendarYear&&y<=maxCalendarYear?y:fallbackYear;
  const m=typeof params.month==='string'&&/^\d{1,2}$/.test(params.month)?Number(params.month):0;
  const month=m>=1&&m<=12?m:0;
  const p=typeof params.page==='string'&&/^\d{1,5}$/.test(params.page)?Number(params.page):1;
  return {year,month,page:Math.min(10000,Math.max(1,p))};
}


// DropWatch navigation rolls over at midnight in the U.S. Eastern release calendar.
export function forwardCalendarPeriods(now=new Date()){
  const today=easternCalendarDay(now);
  const currentYear=Number(today.slice(0,4));
  const currentMonth=Number(today.slice(5,7));
  return [currentYear,currentYear+1].flatMap(year=>[
    ...months.flatMap((_,index)=>year===currentYear&&index+1<currentMonth?[]:[{year,month:index+1}]),
    ...(year>currentYear?[{year,month:0}]:[]),
  ]);
}

export function forwardCalendarSelection(params:{year?:string|string[];month?:string|string[];page?:string|string[]},now=new Date(),availableMonths?:ReadonlySet<string>,includeRecentArchive=false,upcomingMonths?:ReadonlySet<string>){
  const allPeriods=forwardCalendarPeriods(now);
  const currentKey=easternCalendarDay(now).slice(0,7);
  const currentYear=Number(currentKey.slice(0,4));
  const earliestKey=includeRecentArchive?dropwatchRecentArchiveStart(now).slice(0,7):currentKey;
  const nearMonths=allPeriods.filter(period=>period.month!==0).slice(0,3).map(periodKey);
  const cachedMonths=availableMonths?[...new Set([...availableMonths,...nearMonths])]
    .filter(key=>/^\d{4}-(0[1-9]|1[0-2])$/.test(key)&&key>=earliestKey&&Number(key.slice(0,4))<=maxCalendarYear)
    .sort()
    .map(key=>({year:Number(key.slice(0,4)),month:Number(key.slice(5,7))})):null;
  const periods=cachedMonths?cachedMonths.flatMap((period,index)=>[
    period,...(period.year>currentYear&&cachedMonths[index+1]?.year!==period.year&&cachedMonths.some(candidate=>candidate.year===period.year&&availableMonths?.has(periodKey(candidate)))?[{year:period.year,month:0}]:[]),
  ]):allPeriods;
  const first=periods.find(period=>period.month!==0&&periodKey(period)>=currentKey
    &&(!upcomingMonths?(!availableMonths||availableMonths.has(periodKey(period))):upcomingMonths.has(periodKey(period))))??allPeriods[0];
  const requested=calendarFilters(params,first.year);
  const hasPeriod=typeof params.year==='string'||typeof params.month==='string';
  const index=hasPeriod?periods.findIndex(period=>period.year===requested.year&&period.month===requested.month):-1;
  const current=index===-1?first:periods[index];
  const calendarMonths=periods.filter(period=>period.month!==0);
  const pivot=calendarMonths.findIndex(period=>period.year===current.year&&(!current.month||period.month===current.month));
  return {current,periods,page:index===-1?1:requested.page,
    previous:pivot>0?calendarMonths[pivot-1]:pivot<0&&includeRecentArchive
      ?calendarMonths.filter(period=>periodKey(period)<periodKey(current)).at(-1)??null:null,
    next:pivot<0?null:calendarMonths[pivot+1]??null};
}

const periodKey=({year,month}:{year:number;month:number})=>year+'-'+String(month).padStart(2,'0');

export function dropwatchRecentArchiveStart(now:Date){
  const first=new Date(easternCalendarDay(now).slice(0,7)+'-01T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth()-3);
  return first.toISOString().slice(0,10);
}

export function calendarDateRange(year:number,month:number){
  const day=(y:number,m:number)=>y+'-'+String(m).padStart(2,'0')+'-01';
  return {start:day(year,month||1),end:month&&month<12?day(year,month+1):day(year+1,1)};
}

export function featuredReleaseHref(drop:{brand:string;id:string;release_date:string|null}){
  const brand=calendarBrandForName(drop.brand);
  if(!brand)return '/releases/'+drop.id;
  const params=new URLSearchParams({featured:drop.id});
  if(drop.release_date)params.set('year',drop.release_date.slice(0,4));
  return '/releases/'+brand.slug+'?'+params;
}

export const activeDropWatchCapacity=6; // One existing six-card homepage row.

export function homeDrops<T extends {id:string;brand:string;release_date:string|null;release_at:string|null;featured:boolean}>(candidates:T[]){
  const sorted=[...candidates].sort((a,b)=>{
    const date=(a.release_date??'9999-12-31').localeCompare(b.release_date??'9999-12-31');
    if(date)return date;
    const jordan=Number(calendarBrandForName(b.brand)?.slug==='jordan')-Number(calendarBrandForName(a.brand)?.slug==='jordan');
    if(jordan)return jordan;
    const time=(a.release_at?Date.parse(a.release_at):Infinity)-(b.release_at?Date.parse(b.release_at):Infinity);
    return time||Number(b.featured)-Number(a.featured)||a.id.localeCompare(b.id);
  });
  const first=sorted.slice(0,activeDropWatchCapacity);
  const firstDate=first[0]?.release_date;
  if(firstDate&&first.length===activeDropWatchCapacity&&!first.some(drop=>calendarBrandForName(drop.brand)?.slug==='jordan')){
    const jordan=sorted.find(drop=>calendarBrandForName(drop.brand)?.slug==='jordan'&&drop.release_date);
    if(jordan?.release_date&&Date.parse(jordan.release_date)-Date.parse(firstDate)<=7*24*60*60*1000){
      first[activeDropWatchCapacity-1]=jordan;
    }
  }
  return first;
}

const homepageBrandOrder=['jordan','nike','adidas','new-balance','asics','reebok','puma','timberland','gucci'] as const;
const homepageBrandRanks=new Map<string,number>(homepageBrandOrder.map((slug,index)=>[slug,index]));

export function upcomingGridState<T extends {launchAt:number|null}>(cards:readonly T[],now:number|null){
  if(now===null)return {visible:cards,nextExpiry:null};
  const visible:T[]=[];
  let nextExpiry:number|null=null;
  for(const card of cards){
    const launch=card.launchAt;
    if(launch!==null&&Number.isFinite(launch)){
      if(launch<=now)continue;
      if(nextExpiry===null||launch<nextExpiry)nextExpiry=launch;
    }
    visible.push(card);
  }
  return {visible,nextExpiry};
}

export function groupUpcomingDrops<T extends {id:string;brand:string;release_date:string|null;release_at:string|null}>(drops:readonly T[]){
  const compare=(a:T,b:T)=>(a.release_date??'9999-12-31').localeCompare(b.release_date??'9999-12-31')
    || (a.release_at??'9999-12-31').localeCompare(b.release_at??'9999-12-31') || a.id.localeCompare(b.id);
  const groups=calendarBrands.map(brand=>({brand,drops:[] as T[]}));
  const byKey=new Map(groups.map(group=>[group.brand.key,group]));
  const others=new Map<string,T[]>();
  const seen=new Set<string>();
  for(const drop of drops){
    if(seen.has(drop.id))continue;
    seen.add(drop.id);
    const key=drop.brand.trim().toLowerCase();
    const group=byKey.get(key as CalendarBrand['key']);
    if(group)group.drops.push(drop);
    else others.set(key,[...(others.get(key)??[]),drop]);
  }
  const configured=groups.map(({brand,drops})=>({slug:brand.slug,label:brand.slug==='gucci'?'Gucci / Designer':brand.label,drops:drops.sort(compare)}));
  const extra=[...others.values()].map(drops=>({slug:'',label:drops[0].brand,drops:drops.sort(compare)}));
  return [...configured.sort((a,b)=>(homepageBrandRanks.get(a.slug)??Infinity)-(homepageBrandRanks.get(b.slug)??Infinity)),
    ...extra.sort((a,b)=>compare(a.drops[0],b.drops[0]))];
}

const easternDayFormat=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});

export function easternCalendarDay(now:Date){
  const parts=easternDayFormat.formatToParts(now);
  return ['year','month','day'].map(unit=>parts.find(part=>part.type===unit)?.value).join('-');
}

// API candidates are civil dates, not timestamps. Add in UTC after finding the
// Eastern calendar date so daylight-saving changes do not change the range.
export function dropwatchUpcomingWindow(now=new Date()){
  const start=easternCalendarDay(now);
  // TG4 already requests releaseDate >= today sorted ascending, with no
  // upstream end-date filter. The existing two-page/brand and request-budget
  // limits bound actual discovery; do not discard genuine farther-dated rows.
  // The only ceiling here is the supported calendar/date-parser maximum year.
  return {start,through:maxCalendarYear+'-12-31',end:(maxCalendarYear+1)+'-01-01'};
}

export function nextEasternCalendarDay(now:number){
  const today=easternCalendarDay(new Date(now));
  // A local day can last 25 hours when daylight saving time ends.
  let lower=now;
  let upper=now+26*60*60*1000;
  while(upper-lower>1){
    const midpoint=Math.floor((lower+upper)/2);
    if(easternCalendarDay(new Date(midpoint))===today)lower=midpoint;
    else upper=midpoint;
  }
  return upper;
}

export type ReleaseSizeIdentity={brand?:string;model_name?:string;colorway?:string|null;style_code_sku?:string|null;
  retail_price_cents?:number|null;release_date:string|null;release_at:string|null};
type HomepageDrop=ReleaseSizeIdentity&{id:string;imageUrl:string|null;rssPhotoUrl:string|null};
const suffix=/\s*\((men['’]s|women['’]s|unisex)\)\s*$/i;
const normalize=(text:string)=>text.trim().replace(/\s+/g,' ').toLowerCase();
export const releaseModelTitle=(name:string)=>name.replace(suffix,'').trim();

function sizingKey(row:ReleaseSizeIdentity){
  if(!row.brand||!row.model_name||!row.colorway||row.retail_price_cents==null||!row.release_date)return null;
  const model=normalize(releaseModelTitle(row.model_name));
  return model?JSON.stringify([normalize(row.brand),model,normalize(row.colorway),row.release_date,row.release_at,row.retail_price_cents]):null;
}

export function sharedReleaseSizing<T extends ReleaseSizeIdentity>(selected:ReleaseSizeIdentity,candidates:readonly T[]){
  const key=sizingKey(selected);
  if(!key)return null;
  const group=candidates.filter(row=>sizingKey(row)===key);
  const mark=(row:T)=>row.model_name?.match(suffix)?.[1]?.toLowerCase();
  const womens=group.find(row=>mark(row)?.startsWith('women'));
  const mens=group.find(row=>mark(row)?.startsWith('men'))??group.find(row=>!mark(row)
    &&normalize(row.brand??'')==='new balance'&&/^M[A-Z0-9]/i.test(row.style_code_sku??''));
  return womens&&mens&&womens.style_code_sku!==mens.style_code_sku?{mens,womens}:null;
}

function oneHomepageCardPerRelease<T extends HomepageDrop>(drops:readonly T[]):(T&{sharedSizing?:true})[]{
  const groups=new Map<string,{row:T;sourceModel:string;photo:boolean;explicit:boolean;index:number}[]>();
  const result:(T&{sharedSizing?:true})[]=[...drops];
  const discard=new Set<number>();
  for(const [index,row] of drops.entries()){
    const key=sizingKey(row);
    if(!key||!row.model_name)continue;
    const group=groups.get(key)??[];
    group.push({row,sourceModel:normalize(row.model_name),photo:Boolean(row.imageUrl||row.rssPhotoUrl),
      explicit:suffix.test(row.model_name),index});
    groups.set(key,group);
  }
  for(const group of groups.values()){
    if(group.length<2||new Set(group.map(item=>item.sourceModel)).size<2)continue;
    const preferred=[...group].sort((x,y)=>Number(y.photo)-Number(x.photo)||Number(x.explicit)-Number(y.explicit)||x.index-y.index)[0].row;
    result[group[0].index]=sharedReleaseSizing(preferred,group.map(item=>item.row))?{...preferred,sharedSizing:true}:preferred;
    group.slice(1).forEach(item=>discard.add(item.index));
  }
  return result.filter((_,index)=>!discard.has(index));
}

export function homepageRecentStart(now:Date){
  const start=new Date(easternCalendarDay(now)+'T00:00:00Z');
  start.setUTCDate(start.getUTCDate()-6);
  return start.toISOString().slice(0,10);
}

export function homepageReleaseHasLaunched(drop:ReleaseSizeIdentity,now:Date){
  if(drop.release_at){
    const launch=Date.parse(drop.release_at);
    return Number.isFinite(launch)&&launch<=now.getTime();
  }
  return drop.release_date!==null&&drop.release_date<easternCalendarDay(now);
}

export function groupPublishedHomepageDrops<T extends HomepageDrop&{brand:string}>(drops:readonly T[]){
  return groupUpcomingDrops(oneHomepageCardPerRelease(drops));
}

export function selectPublishedHomepageDrops<T extends HomepageDrop&{brand:string;status:'confirmed'|'rumored'}>(drops:readonly T[],now:Date){
  const start=homepageRecentStart(now);
  const today=easternCalendarDay(now);
  return groupPublishedHomepageDrops(drops).map(group=>{
    const upcoming=group.drops.filter(drop=>!homepageReleaseHasLaunched(drop,now));
    const recent=group.drops.filter(drop=>drop.status==='confirmed'&&drop.release_date!==null
      &&drop.release_date>=start&&drop.release_date<=today&&homepageReleaseHasLaunched(drop,now));
    return {...group,drops:[...upcoming,...recent.reverse().slice(0,Math.max(0,4-upcoming.length))]};
  });
}

/** At a known launch time, or the next Eastern midnight for date-only releases. */
export function dropwatchLaunchExpiry(drop:ReleaseSizeIdentity):number|null{
  if(drop.release_at){
    const launch=Date.parse(drop.release_at);
    return Number.isFinite(launch)?launch:null;
  }
  if(!drop.release_date||!/^\d{4}-\d{2}-\d{2}$/.test(drop.release_date))return null;
  const noon=Date.parse(drop.release_date+'T16:00:00Z');
  return Number.isFinite(noon)&&new Date(noon).toISOString().startsWith(drop.release_date)?nextEasternCalendarDay(noon):null;
}

export const dropwatchPostReleaseGraceMs=24*60*60*1000;

export function activeDropWatchExpiry(drop:ReleaseSizeIdentity){
  const launch=dropwatchLaunchExpiry(drop);
  return launch===null?null:launch+dropwatchPostReleaseGraceMs;
}

export function selectDropWatchGraceReleases<T extends HomepageDrop&{status:'confirmed'|'rumored'}>(
  past:readonly T[],now:Date,
){
  return past.filter(drop=>drop.status==='confirmed'
    &&homepageReleaseHasLaunched(drop,now)&&(activeDropWatchExpiry(drop)??0)>now.getTime()).slice(0,activeDropWatchCapacity);
}

const activeMix=['jordan','nike','other'] as const;
const activeMixWeight={jordan:38,nike:28,other:34};

/** Rotate published confirmed facts already cached; photos are optional and separately rights-gated. */
export function selectActiveDropWatch<T extends HomepageDrop&{brand:string;status:'confirmed'|'rumored';featured:boolean}>(
  published:readonly T[],now:Date,limit=activeDropWatchCapacity,mix:Readonly<typeof activeMixWeight>=activeMixWeight,
){
  const seen=new Set<string>();
  const eligible=published.filter(drop=>{
    if(seen.has(drop.id)||drop.status!=='confirmed'||!drop.release_date)return false;
    const expiry=activeDropWatchExpiry(drop);
    if(expiry===null||expiry<=now.getTime())return false;
    seen.add(drop.id);
    return true;
  });
  const candidates=oneHomepageCardPerRelease(eligible);
  const withinBrand=(a:T,b:T)=>(a.release_date??'').localeCompare(b.release_date??'')
    ||(dropwatchLaunchExpiry(a)??Infinity)-(dropwatchLaunchExpiry(b)??Infinity)
    ||Number(b.featured)-Number(a.featured)||a.id.localeCompare(b.id);
  const buckets:Record<(typeof activeMix)[number],typeof candidates>={jordan:[],nike:[],other:[]};
  for(const drop of candidates){
    const slug=calendarBrandForName(drop.brand)?.slug;
    const bucket=slug==='jordan'||slug==='nike'?slug:'other';
    buckets[bucket].push(drop);
  }
  for(const bucket of activeMix)buckets[bucket].sort((a,b)=>
    (a.release_date??'').localeCompare(b.release_date??'')||
    (dropwatchLaunchExpiry(a)??Infinity)-(dropwatchLaunchExpiry(b)??Infinity)||
    (bucket==='other'?(homepageBrandRanks.get(calendarBrandForName(a.brand)?.slug??'')??100)
      -(homepageBrandRanks.get(calendarBrandForName(b.brand)?.slug??'')??100):0)||withinBrand(a,b));
  const used={jordan:0,nike:0,other:0};
  const selected:typeof candidates=[];
  while(selected.length<limit&&selected.length<candidates.length){
    const score=(bucket:(typeof activeMix)[number])=>mix[bucket]*(selected.length+1)-100*used[bucket];
    const target=[...activeMix].sort((a,b)=>score(b)-score(a))[0];
    // No purchase/API request to chase the mix. Favor the best cached lane left.
    const bucket=[target,...activeMix].find(lane=>used[lane]<buckets[lane].length);
    if(!bucket)break;
    selected.push(buckets[bucket][used[bucket]++]);
  }
  return selected;
}

export function sortHomepageChronological<T extends ReleaseSizeIdentity>(drops:readonly T[]){
  return [...drops].sort((a,b)=>(a.release_date??'9999-12-31').localeCompare(b.release_date??'9999-12-31')
    ||(dropwatchLaunchExpiry(a)??Infinity)-(dropwatchLaunchExpiry(b)??Infinity));
}

export function selectMonthlyHomepageDrops<T extends HomepageDrop>(drops:readonly T[],now:Date=new Date()){
  const today=easternCalendarDay(now);
  const currentMonth=today.slice(0,7);
  const launchMs=(value:string|null)=>value===null?Infinity:Date.parse(value);
  const upcoming=drops.filter(drop=>drop.release_date!==null&&drop.release_date.slice(0,7)===currentMonth&&
    (drop.release_at===null?drop.release_date>=today:launchMs(drop.release_at)>now.getTime()));
  const ranked=oneHomepageCardPerRelease(upcoming.sort((a,b)=>(a.release_date??'').localeCompare(b.release_date??'')||
    launchMs(a.release_at)-launchMs(b.release_at)||a.id.localeCompare(b.id))).slice(0,30);
  const visible=ranked.filter((drop,index)=>index<25||Boolean(drop.imageUrl||drop.rssPhotoUrl));
  return {visible,awaitingApproval:ranked.length-visible.length};
}

export function shiftCalendarMonth(year:number,month:number,delta:-1|1){
  const offset=year*12+(month-1)+delta;
  const nextYear=Math.floor(offset/12);
  return nextYear<minCalendarYear||nextYear>maxCalendarYear?null:{year:nextYear,month:offset%12+1};
}

// Only the homepage picture showcase uses this gate. The full calendar still
// lists published releases while their photography is being sourced.
export function illustratedHomepageDrops<T extends {imageUrl:string|null;rssPhotoUrl:string|null}>(drops:readonly T[]):T[]{
  return drops.filter(drop=>Boolean(drop.imageUrl||drop.rssPhotoUrl));
}

/** Fill genuine homepage gaps without assigning another brand to the missing shoe. */
export function recentHomepagePhotoReplacements<T extends HomepageDrop&{brand:string;status:'confirmed'|'rumored'}>(
  published:readonly T[], now:Date, shown:ReturnType<typeof selectPublishedHomepageDrops<T>>,
){
  const baseline=selectPublishedHomepageDrops(published,now);
  const counts=new Map(shown.map(group=>[group.slug||group.label,group.drops.length]));
  const gaps=baseline.reduce((sum,group)=>{
    const missing=group.drops.filter(drop=>homepageReleaseHasLaunched(drop,now)&&!drop.imageUrl&&!drop.rssPhotoUrl).length;
    return sum+Math.min(missing,Math.max(0,group.drops.length-(counts.get(group.slug||group.label)??0)));
  },0);
  if(!gaps)return [];
  const ids=new Set(shown.flatMap(group=>group.drops.map(drop=>drop.id)));
  const start=homepageRecentStart(now);
  const today=easternCalendarDay(now);
  return oneHomepageCardPerRelease(illustratedHomepageDrops(published))
    .filter(drop=>!ids.has(drop.id)&&drop.status==='confirmed'&&drop.release_date!==null
      &&drop.release_date>=start&&drop.release_date<=today&&homepageReleaseHasLaunched(drop,now))
    .sort((a,b)=>(b.release_date??'').localeCompare(a.release_date??'')
      ||(b.release_at??'').localeCompare(a.release_at??'')||a.id.localeCompare(b.id))
    .slice(0,Math.min(4,gaps));
}

