import Link from 'next/link';
import {ReleaseGrid} from '@/components/DropWatch';
import {calendarBrands,calendarFilters,calendarYear,maxCalendarYear,minCalendarYear,months,type CalendarBrand} from '@/lib/dropwatch-calendar';
import {findPublicDrop,listBrandCalendar,type DisplayDrop} from '@/lib/dropwatch-public';
import {configured,db} from '@/lib/server';

const pill='inline-flex min-h-10 items-center rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426] ';
const activePill=pill+'border-[#F58426] bg-[#3b2516] text-[#ffac63]';
const inactivePill=pill+'border-[#006BB6] bg-[#0b233b] text-blue-100 hover:border-[#F58426]';

export function BrandPills({selected,year}:{selected?:CalendarBrand;year?:number}){
  const yearQuery=year===undefined?'':'?year='+year;
  return <nav aria-label="Release calendar brands" className="flex flex-wrap gap-2">
    <Link href="/releases" className={!selected?activePill:inactivePill} aria-current={!selected?'page':undefined}>All brands</Link>
    {calendarBrands.map(brand=><Link key={brand.slug} href={'/releases/'+brand.slug+yearQuery}
      className={selected?.slug===brand.slug?activePill:inactivePill} aria-current={selected?.slug===brand.slug?'page':undefined}>{brand.label}</Link>)}
  </nav>;
}

async function featuredDrop(brand:CalendarBrand,featured:string|undefined,year:number,month:number){
  if(!featured||!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(featured)||!configured())return null;
  try {
    const drop=await findPublicDrop(await db(),featured);
    if(!drop||drop.brand.trim().toLowerCase()!==brand.key)return null;
    if(drop.release_date&&!drop.release_date.startsWith(String(year)+(month?'-'+String(month).padStart(2,'0'):'-')))return null;
    if(!drop.release_date&&month)return null;
    return drop;
  } catch (error) {
    console.error('DropWatch selected release lookup failed',error);
    return null;
  }
}

export async function BrandReleaseCalendar({brand,params}:{brand:CalendarBrand;params:Record<string,string|string[]|undefined>}){
  const currentYear=calendarYear();
  const {year,month,page}=calendarFilters(params,currentYear);
  const base='/releases/'+brand.slug;
  const href=(nextYear:number,nextMonth:number,nextPage=1,featured?:string)=>{
    const query=new URLSearchParams({year:String(nextYear)});
    if(nextMonth)query.set('month',String(nextMonth));
    if(nextPage>1)query.set('page',String(nextPage));
    if(featured)query.set('featured',featured);
    return base+'?'+query;
  };
  const feature=await featuredDrop(brand,typeof params.featured==='string'?params.featured:undefined,year,month);
  const limit=48;
  const {drops,error,more}=await listBrandCalendar(brand,year,month,(page-1)*limit,limit,feature?.id);
  const byMonth=new Map<number,DisplayDrop[]>();
  for(const drop of drops){
    const key=Number(drop.release_date?.slice(5,7));
    if(!key)continue;
    byMonth.set(key,[...(byMonth.get(key)??[]),drop]);
  }
  return <section className="space-y-6" aria-labelledby="brand-calendar-heading">
    <header className="space-y-3 rounded-2xl border border-[#006BB6] bg-gradient-to-br from-[#081c31] via-[#103e64] to-[#006BB6] p-5 sm:p-8">
      <p className="text-xs font-black uppercase tracking-[0.2em] text-[#ffac63]">SoldKicks DropWatch™</p>
      <h1 id="brand-calendar-heading" className="text-3xl sm:text-5xl">{brand.label} Release Calendar</h1>
      <p className="max-w-xl text-sm text-blue-50 sm:text-base">Browse releases listed for the U.S. by month. Unconfirmed dates may change.</p>
      <Link href="/releases/alerts" className="button">My Drop Alerts</Link>
    </header>
    <BrandPills selected={brand} year={year}/>
    {feature&&<section aria-labelledby="selected-release-heading" className="space-y-3">
      <h2 id="selected-release-heading">Selected sneaker</h2>
      <ReleaseGrid drops={[feature]} showOfficialLinks/>
    </section>}
    <section aria-label="Calendar filters" className="space-y-3">
      <nav className="flex flex-wrap items-center gap-2" aria-label="Calendar year">
        {year>minCalendarYear&&<Link className={inactivePill} href={href(year-1,month)} aria-label={'Browse releases in '+(year-1)}>← {year-1}</Link>}
        <span className={activePill} aria-current="date">{year}</span>
        {year<maxCalendarYear&&<Link className={inactivePill} href={href(year+1,month)} aria-label={'Browse releases in '+(year+1)}>{year+1} →</Link>}
        {year!==currentYear&&<Link className={inactivePill} href={href(currentYear,0)}>Current year</Link>}
      </nav>
      <nav className="flex flex-wrap gap-2" aria-label="Calendar months">
        <Link className={month===0?activePill:inactivePill} href={href(year,0)} aria-current={month===0?'page':undefined}>All months</Link>
        {months.map((label,i)=><Link key={label} className={month===i+1?activePill:inactivePill} href={href(year,i+1)}
          aria-current={month===i+1?'page':undefined}>{label}</Link>)}
      </nav>
    </section>
    {error?<p role="status" className="panel">The release calendar is temporarily unavailable.</p>
      :byMonth.size===0?<p className="panel">{page>1?'No more results on this page.':feature?'No other releases are listed for this period.':'No releases are listed for this period yet.'}</p>
      :Array.from(byMonth,([number,rows])=><section key={number} className="space-y-3" aria-labelledby={'brand-month-'+number}>
        <h2 id={'brand-month-'+number}>{months[number-1]} {year}</h2>
        <ReleaseGrid drops={rows} showOfficialLinks/>
      </section>)}
    {(page>1||more)&&<nav aria-label="Brand calendar pagination" className="flex flex-wrap items-center gap-3">
      {page>1&&<Link className="button" href={href(year,month,page-1,feature?.id)}>Previous page</Link>}
      <span className="text-sm text-zinc-300">Page {page}</span>
      {more&&<Link className="button" href={href(year,month,page+1,feature?.id)}>Next page</Link>}
    </nav>}
  </section>;
}
