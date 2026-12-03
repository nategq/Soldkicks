export const calendarBrands=[
  {slug:'jordan',label:'Jordan',key:'jordan',host:'nike.com',official:'https://www.nike.com/launch/'},
  {slug:'nike',label:'Nike',key:'nike',host:'nike.com',official:'https://www.nike.com/launch/'},
  {slug:'reebok',label:'Reebok',key:'reebok',host:'reebok.com',official:'https://www.reebok.com/pages/coming-soon'},
  {slug:'adidas',label:'Adidas',key:'adidas',host:'adidas.com',official:'https://www.adidas.com/us/release-dates'},
  {slug:'new-balance',label:'New Balance',key:'new balance',host:'newbalance.com',official:'https://www.newbalance.com/nb-launches/'},
  {slug:'asics',label:'ASICS',key:'asics',host:'asics.com',official:'https://www.asics.com/us/en-us/releases/'},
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

export function homeDrops<T extends {id:string;brand:string;release_date:string|null;release_at:string|null;featured:boolean}>(candidates:T[]){
  const sorted=[...candidates].sort((a,b)=>{
    const date=(a.release_date??'9999-12-31').localeCompare(b.release_date??'9999-12-31');
    if(date)return date;
    const jordan=Number(calendarBrandForName(b.brand)?.slug==='jordan')-Number(calendarBrandForName(a.brand)?.slug==='jordan');
    if(jordan)return jordan;
    const time=(a.release_at?Date.parse(a.release_at):Infinity)-(b.release_at?Date.parse(b.release_at):Infinity);
    return time||Number(b.featured)-Number(a.featured)||a.id.localeCompare(b.id);
  });
  const first=sorted.slice(0,6);
  const firstDate=first[0]?.release_date;
  if(firstDate&&first.length===6&&!first.some(drop=>calendarBrandForName(drop.brand)?.slug==='jordan')){
    const jordan=sorted.find(drop=>calendarBrandForName(drop.brand)?.slug==='jordan'&&drop.release_date);
    if(jordan?.release_date&&Date.parse(jordan.release_date)-Date.parse(firstDate)<=7*24*60*60*1000){
      first[5]=jordan;
    }
  }
  return first;
}
