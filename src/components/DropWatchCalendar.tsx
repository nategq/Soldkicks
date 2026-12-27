import Link from 'next/link';
import DropWatchMonthSelect from './DropWatchMonthSelect';
import {ReleaseGrid} from '@/components/DropWatch';
import {activeDropWatchExpiry,calendarBrands,dropwatchLaunchExpiry,forwardCalendarSelection,easternCalendarDay,homepageReleaseHasLaunched,months,selectDropWatchGraceReleases,type CalendarBrand} from '@/lib/dropwatch-calendar';
import {findPublicDrop,listForwardCalendar,listForwardCalendarMonths,listPublicDrops,type DisplayDrop} from '@/lib/dropwatch-public';
import {configured,db} from '@/lib/server';
import DropWatchCalendarRefresh from './DropWatchCalendarRefresh';
import DropWatchReportedReleases from './DropWatchReportedReleases';
import reportedReleases from '@/data/dropwatch-reported-releases.json';
import {selectReportedRoadmap} from '@/lib/dropwatch-reported-calendar';

const pill='inline-flex min-h-10 items-center shrink-0 rounded-full border px-3 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426] ';
const activePill=pill+'border-[#F58426] bg-[#3b2516] text-[#ffac63]';
const inactivePill=pill+'border-[#006BB6] bg-[#0b233b] text-blue-100 hover:border-[#F58426]';

export function BrandPills({selected,year,month}:{selected?:CalendarBrand;year?:number;month?:number}){
  const yearQuery=year===undefined?'':'?year='+year+(month===undefined?'':'&month='+month);
  return <nav aria-label="Release calendar brands" className="flex min-w-0 flex-nowrap gap-2 overflow-x-auto whitespace-nowrap py-1 pl-1">
    <Link href={'/releases'+yearQuery} className={!selected?activePill:inactivePill} aria-current={!selected?'page':undefined}>All brands</Link>
    {calendarBrands.map(brand=><Link key={brand.slug} href={'/releases/'+brand.slug+yearQuery}
      className={selected?.slug===brand.slug?activePill:inactivePill} aria-current={selected?.slug===brand.slug?'page':undefined}>{brand.label}</Link>)}
  </nav>;
}

async function featuredDrop(brand:CalendarBrand,featured:string|undefined,year:number,month:number,now:Date,explicitPeriod:boolean){
  if(!featured||!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(featured)||!configured())return null;
  try {
    const drop=await findPublicDrop(await db(),featured);
    if(!drop||drop.brand.trim().toLowerCase()!==brand.key)return null;
    if(!drop.release_date||
      (homepageReleaseHasLaunched(drop,now)&&(!explicitPeriod||drop.status!=='confirmed'))||
      !drop.release_date.startsWith(String(year)+(month?'-'+String(month).padStart(2,'0'):'-')))return null;
    return drop;
  } catch (error) {
    console.error('DropWatch selected release lookup failed',error);
    return null;
  }
}

export async function BrandReleaseCalendar({brand,params}:{brand?:CalendarBrand;params:Record<string,string|string[]|undefined>}){
  const now=new Date();
  const selectedRelease=brand&&typeof params.featured==='string'?params.featured:undefined;
  const {months:availableMonths,upcomingMonths}=await listForwardCalendarMonths(brand,now,true).catch(error=>{
    console.error('DropWatch calendar month lookup failed',error);
    const currentMonth=new Set([easternCalendarDay(now).slice(0,7)]);
    return {months:currentMonth,upcomingMonths:currentMonth};
  });
  // A source-backed reported month remains navigable even before a confirmed
  // calendar ID exists; reported records are still labeled separately below.
  for(const row of selectReportedRoadmap(reportedReleases,easternCalendarDay(now),[],brand?.key)){
    if(row.reportedDate)availableMonths.add(row.reportedDate.slice(0,7));
  }
  const {current:{year,month},periods,previous,next,page}=forwardCalendarSelection(params,now,availableMonths,true,upcomingMonths);
  const explicitPeriod=typeof params.year==='string'&&params.year===String(year)
    &&typeof params.month==='string'&&/^\d{1,2}$/.test(params.month)&&Number(params.month)===month;
  const base=brand?'/releases/'+brand.slug:'/releases';
  const href=(nextYear:number,nextMonth:number,nextPage=1,featured?:string)=>{
    const query=new URLSearchParams({year:String(nextYear)});
    query.set('month',String(nextMonth));
    if(nextPage>1)query.set('page',String(nextPage));
    if(featured)query.set('featured',featured);
    return base+'?'+query;
  };
  const feature=brand?await featuredDrop(brand,selectedRelease,year,month,now,explicitPeriod):null;
  const limit=48;
  const showRecent=!brand&&Object.keys(params).length===0;
  const [{drops,error,more},{drops:released},{drops:nextDrops}]=await Promise.all([
    periods.length?listForwardCalendar({brand,year,month,offset:(page-1)*limit,limit,excludeId:feature?.id,now,includeRecentArchive:explicitPeriod})
      :{drops:[],error:false,more:false},
    showRecent?listPublicDrops({past:true,now,limit}):{drops:[]},
    // Default view also populates the next month with confirmed releases so
    // upcoming drops are visible without changing the month selector.
    showRecent&&next?listForwardCalendar({year:next.year,month:next.month,offset:0,limit,now})
      :{drops:[]},
  ]);
  const recent=selectDropWatchGraceReleases(released,now);
  const recentIds=new Set(recent.map(drop=>drop.id));
  const nextGraceExpiry=[...recent.map(activeDropWatchExpiry),...drops.map(dropwatchLaunchExpiry)]
    .reduce<number|null>((next,event)=>event!==null&&event>now.getTime()&&(next===null||event<next)?event:next,null);
  const withArchiveLabel=(drop:DisplayDrop)=>explicitPeriod&&drop.status==='confirmed'&&homepageReleaseHasLaunched(drop,now)
    ?{...drop,homepageReleaseLabel:'Released'}:drop;
  const byMonth=new Map<number,DisplayDrop[]>();
  for(const drop of drops){
    if(recentIds.has(drop.id))continue;
    const key=Number(drop.release_date?.slice(5,7));
    if(!key)continue;
    byMonth.set(key,[...(byMonth.get(key)??[]),drop]);
  }
  return <section className="space-y-6" aria-labelledby="brand-calendar-heading">
    <header className="space-y-3 rounded-2xl border border-[#006BB6] bg-gradient-to-br from-[#081c31] via-[#103e64] to-[#006BB6] p-5 sm:p-8">
      <p className="text-xs font-black uppercase tracking-[0.2em] text-[#ffac63]">SoldKicks DropWatch™</p>
      <h1 id="brand-calendar-heading" className="text-3xl sm:text-5xl">{brand?.label??'Sneaker'} Release Calendar</h1>
      <p className="max-w-xl text-sm text-blue-50 sm:text-base">Choose a month to see published U.S. release facts, including released cards from this month and the previous three calendar months. All future months with published facts remain available. Photos appear only when approved; unconfirmed dates may change.</p>
      <Link href="/releases/alerts" className="button">My Drop Alerts</Link>
    </header>
    <BrandPills selected={brand} year={year} month={month}/>
    {periods.length>0&&<nav aria-label="Calendar month and year" className="flex items-center justify-center gap-2">
      {previous?<Link href={href(previous.year,previous.month)} className={inactivePill} aria-label="Previous month with releases">‹</Link>:
        <span className={inactivePill+' opacity-50'} aria-hidden="true">‹</span>}
      <DropWatchMonthSelect base={base} year={year} month={month} periods={periods} labels={months}/>
      {next?<Link href={href(next.year,next.month)} className={inactivePill} aria-label="Next month with releases">›</Link>:
        <span className={inactivePill+' opacity-50'} aria-hidden="true">›</span>}
    </nav>}
    {showRecent&&<DropWatchCalendarRefresh initialDay={easternCalendarDay(now)} nextLaunchAt={nextGraceExpiry}/>}
    {recent.length>0&&<section className="space-y-3" aria-labelledby="calendar-recent-heading">
      <h2 id="calendar-recent-heading">Just Released</h2>
      <ReleaseGrid drops={recent.map(drop=>({...drop,homepageReleaseLabel:'Released'}))} compact postReleaseGrace/>
    </section>}
    {feature&&<section aria-labelledby="selected-release-heading" className="space-y-3">
      <h2 id="selected-release-heading">Selected sneaker</h2>
      <ReleaseGrid drops={[withArchiveLabel(feature)]}/>
    </section>}
    {error?<p role="status" className="panel">The release calendar is temporarily unavailable.</p>
      :byMonth.size===0&&nextDrops.length===0?<div className="panel space-y-2">
        <p>{page>1?'No more releases on this page.':feature?'No other published releases are listed for this period.':explicitPeriod?'No published releases are listed for this period.':'New releases will appear as verified release facts are added. A photo may still be pending.'}</p>
        {brand?<Link className="underline" href={'/releases?year='+year+'&month='+month}>See all brands for this period</Link>:
          <Link className="underline" href="/releases">Back to the current month</Link>}
      </div>
      :Array.from(byMonth,([number,rows])=><section key={number} className="space-y-3" aria-labelledby={'brand-month-'+number}>
        <h2 id={'brand-month-'+number}>{months[number-1]} {year}</h2>
        <ReleaseGrid drops={rows.map(withArchiveLabel)}/>
      </section>)}
    {!error&&showRecent&&next&&nextDrops.length>0&&<section className="space-y-3" aria-labelledby={'brand-month-'+next.month+'-'+next.year}>
      <h2 id={'brand-month-'+next.month+'-'+next.year}>{months[next.month-1]} {next.year}</h2>
      <ReleaseGrid drops={nextDrops}/>
    </section>}
    {page===1&&<DropWatchReportedReleases today={easternCalendarDay(now)} brandKey={brand?.key} visibleSkus={[...drops,...nextDrops,...recent,...(feature?[feature]:[])].map(drop=>drop.style_code_sku)}/>}
    {(page>1||more)&&<nav aria-label="Brand calendar pagination" className="flex flex-wrap items-center gap-3">
      {page>1&&<Link className="button" href={href(year,month,page-1,feature?.id)}>Previous page</Link>}
      <span className="text-sm text-zinc-300">Page {page}</span>
      {more&&<Link className="button" href={href(year,month,page+1,feature?.id)}>Next page</Link>}
    </nav>}
  </section>;
}
