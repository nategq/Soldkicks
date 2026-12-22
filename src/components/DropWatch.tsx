import DropWatchProductImage from './DropWatchProductImage';
import Link from 'next/link';
import type {ReactNode} from 'react';
import {dollars} from '@/lib/market';
import {formatLaunch,listHomepageDrops,type DisplayDrop,type PublicDrop} from '@/lib/dropwatch-public';
import {activeDropWatchExpiry,dropwatchLaunchExpiry,easternCalendarDay,groupPublishedHomepageDrops,homepageReleaseHasLaunched,releaseModelTitle,sortHomepageChronological,selectActiveDropWatch,selectPublishedHomepageDrops} from '@/lib/dropwatch-calendar';
import DropWatchCountdown from './DropWatchCountdown';
import DropWatchUpcomingGrid from './DropWatchUpcomingGrid';
import DropWatchCalendarRefresh from './DropWatchCalendarRefresh';
import DropWatchDisclosure from './DropWatchDisclosure';
import DropWatchReportedReleases from './DropWatchReportedReleases';
import DropWatchReleaseActions from './DropWatchReleaseActions';
import calendarPhotoStyles from './DropWatchCalendarPhotos.module.css';
import FootwearCommunityFeedback from './FootwearCommunityFeedback';
import {footwearCommunityEnabled} from '@/lib/footwear-community-environment';
import {listRadarPhotoUrls} from '@/lib/dropwatch-radar-photos';

const homepageShelfCapacity=8;
const homepageFeaturedMix={jordan:50,nike:25,other:25}; // Four, two, and two when all eight slots can be filled.
const shelfLinkClass='shrink-0 text-right text-xs font-semibold text-[#ffac63] hover:underline sm:text-sm';

export function ReleasePhoto({drop,showcase=false,square=false}:{drop:DisplayDrop;showcase?:boolean;square?:boolean}){
  return <div className={'flex w-full items-center justify-center overflow-hidden bg-[#081c31] '+(square?'aspect-square':showcase?'aspect-square sm:aspect-[5/4]':'aspect-[4/3]')}>
    <DropWatchProductImage width={640} height={480} src={drop.imageUrl??drop.rssPhotoUrl} alternateSrc={drop.imageUrl?drop.rssPhotoUrl:null} alt={[drop.brand,drop.model_name,drop.colorway].filter(Boolean).join(' ')}
      className="h-full w-full object-contain p-1.5" fallback={<div data-dropwatch-photo-missing="" className="space-y-2 p-6 text-center">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" className="mx-auto size-10 text-[#ffac63]">
            <path strokeLinecap="round" strokeLinejoin="round" d="m2.5 15.5 1.8-3 4 1 2.7-6 3 1.5 3 4.5 4 1.3.5 3.2H2.5zm9.8-5.2-2 .7m3.3 1.3-2.1.7M3 16.3h18"/>
          </svg>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">Photo pending</p>
        </div>}/>
  </div>;
}

export function ReleaseBadge({drop}:{drop:Pick<PublicDrop,'status'>}){
  return drop.status==='confirmed'
    ? <span className="w-fit rounded-full border border-blue-300/60 bg-[#103e64] px-2.5 py-1 text-xs font-semibold text-white">Confirmed</span>
    : <span className="w-fit rounded-full border border-orange-300/60 bg-[#3b2516] px-2.5 py-1 text-xs font-semibold text-orange-200">Rumored / Unconfirmed</span>;
}

export function ReleaseTiming({drop,retail,releasedLabel}:{drop:PublicDrop;retail?:ReactNode;releasedLabel?:string}){
  const eligible=drop.status==='confirmed'&&drop.release_at;
  const dateTime=eligible||drop.release_date;
  return <div className="space-y-0.5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      {dateTime?<time className="block text-sm text-blue-100" dateTime={dateTime}>{formatLaunch(drop)}</time>
        :<p className="text-sm text-blue-100">{formatLaunch(drop)}</p>}
      {retail}
    </div>
    {releasedLabel?<p className="text-xs font-semibold text-blue-200">{releasedLabel}</p>:eligible?<DropWatchCountdown launch={eligible}/>:drop.status==='confirmed'&&drop.release_date?
      <p className="text-xs text-zinc-300">Launch time not announced</p>:null}
  </div>;
}

type ReleaseCardDrop=DisplayDrop&{sharedSizing?:true;homepageReleaseLabel?:string};

function CompactReleaseCard({drop,keepLaunchDay=false,square=false}:{drop:ReleaseCardDrop;keepLaunchDay?:boolean;square?:boolean}){
  const price=drop.retail_price_cents!==null?dollars(drop.retail_price_cents):null;
  return <div className="flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-[#006BB6] bg-[#0b233b] transition-colors hover:border-[#F58426]">
  <Link href={'/releases/'+drop.id} className="flex min-w-0 flex-1 flex-col">
    <ReleasePhoto drop={drop} showcase square={square}/>
    <div className="min-w-0 space-y-2 px-2 py-2 sm:p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold leading-tight">
        <span className="uppercase tracking-wide text-blue-100">{drop.brand}</span>
        <span className={drop.status==='confirmed'?'text-blue-200':'text-[#ffac63]'}>{drop.status==='confirmed'?'Confirmed':'Unconfirmed'}</span>
      </div>
      <h3 className="text-sm font-extrabold leading-snug wrap-break-word">{drop.sharedSizing?releaseModelTitle(drop.model_name):drop.model_name}</h3>
      {drop.sharedSizing&&<p className="text-xs font-semibold text-blue-200">Men’s / Women’s</p>}
      <p className="text-xs leading-snug text-zinc-300 wrap-break-word">{drop.colorway||'Colorway details pending'}</p>
      <div className="flex flex-col items-start gap-1 text-xs text-blue-100">
        <time className="font-semibold" dateTime={drop.release_date??undefined}>{drop.release_date?new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'}).format(new Date(drop.release_date)):'Release date pending'}</time>
        <span>{price?<>{price} <span className="text-zinc-300">US retail</span></>:'Retail price pending'}</span>
      </div>
      {drop.style_code_sku&&<p className="text-[11px] text-zinc-300 wrap-break-word">Style {drop.style_code_sku}</p>}
      {drop.release_changed_at&&<p className="text-[11px] font-semibold text-[#ffac63]">Release date updated</p>}
      {drop.homepageReleaseLabel?<p className="text-[11px] font-semibold text-blue-200">{drop.homepageReleaseLabel}</p>:
        drop.status==='confirmed'&&drop.release_at&&<DropWatchCountdown launch={drop.release_at} compact releasedLabel={keepLaunchDay?'Released today':undefined}/>}
    </div>
  </Link>
    <DropWatchReleaseActions drop={drop} compact released={drop.status==='confirmed'&&homepageReleaseHasLaunched(drop,new Date())}/>
    {footwearCommunityEnabled()&&<FootwearCommunityFeedback kind="release" id={drop.id} compact/>}
  </div>;
}

export function ReleaseGrid({drops,compact=false,refreshOnExpire=false,keepLaunchDay=false,requirePhoto=false,postReleaseGrace=false,shelfLabel}:{drops:ReleaseCardDrop[];compact?:boolean;refreshOnExpire?:boolean;keepLaunchDay?:boolean;requirePhoto?:boolean;postReleaseGrace?:boolean;shelfLabel?:string}){
  if(compact)return <DropWatchUpcomingGrid refreshOnExpire={refreshOnExpire} requirePhoto={requirePhoto} shelfLabel={shelfLabel} cards={drops.map(drop=>({
    id:drop.id,launchAt:keepLaunchDay?null:postReleaseGrace?activeDropWatchExpiry(drop):dropwatchLaunchExpiry(drop),content:<CompactReleaseCard drop={drop} keepLaunchDay={keepLaunchDay} square={Boolean(shelfLabel)}/>,
  }))}/>;
  const listed=requirePhoto?drops.filter(drop=>drop.imageUrl||drop.rssPhotoUrl):drops;
  const grid=<ul className={"grid gap-4 sm:grid-cols-2 xl:grid-cols-4"+(requirePhoto?" "+calendarPhotoStyles.verified:"")}>
    {listed.map(drop=>{
          return <li key={drop.id} className="flex min-w-0 flex-col gap-2">
      <Link href={'/releases/'+drop.id} className="block flex-1 overflow-hidden rounded-2xl border border-[#006BB6] bg-[#0b233b] transition-colors hover:border-[#F58426]">
        <ReleasePhoto drop={drop} showcase/>
        <div className="space-y-3 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2"><ReleaseBadge drop={drop}/>{drop.featured&&<span className="text-xs font-semibold uppercase text-[#ffac63]">Featured</span>}</div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-200">{drop.brand}</p>
            <h3 className="mt-1 text-lg font-extrabold leading-tight wrap-break-word">{drop.model_name}</h3>
            {drop.colorway&&<p className="mt-1 text-sm text-zinc-300 wrap-break-word">{drop.colorway}</p>}
          </div>
          <ReleaseTiming drop={drop} releasedLabel={drop.homepageReleaseLabel} retail={drop.retail_price_cents!==null?<span className="text-xs text-blue-100">{dollars(drop.retail_price_cents)} US retail</span>:null}/>
          {drop.style_code_sku&&<p className="text-xs text-zinc-300 wrap-break-word">Style {drop.style_code_sku}</p>}
          {drop.release_changed_at&&<p className="text-xs font-semibold text-[#ffac63]">Release date updated</p>}
        </div>
      </Link>
      <DropWatchReleaseActions drop={drop} released={drop.status==='confirmed'&&homepageReleaseHasLaunched(drop,new Date())}/>
      {footwearCommunityEnabled()&&<FootwearCommunityFeedback kind="release" id={drop.id} compact/>}
    </li>})}
  </ul>;
  return requirePhoto?<>{grid}<p className="panel">Check back for more release photos.</p></>:grid;
}

export default async function DropWatch(){
  const now=new Date();
  const {drops,error}=await listHomepageDrops(now);
  // Reuse only exact brand/SKU photos that were already attested for public
  // DropWatch display. Product facts and card count do not depend on imagery.
  const missing=drops.filter(drop=>!drop.imageUrl&&!drop.rssPhotoUrl);
  const approvedPhotos=await listRadarPhotoUrls(missing.map(drop=>({brand:drop.brand,sku:drop.style_code_sku}))).catch(()=>new Map<string,string>());
  const published=drops.map(drop=>!drop.imageUrl&&!drop.rssPhotoUrl&&approvedPhotos.has(drop.brand+'|'+drop.style_code_sku)?
    {...drop,imageUrl:approvedPhotos.get(drop.brand+'|'+drop.style_code_sku)!}:drop);
  const today=easternCalendarDay(now);
  const groups=selectPublishedHomepageDrops(published,now).filter(group=>group.drops.length>0||!['puma','timberland'].includes(group.slug));
  const active=sortHomepageChronological(selectActiveDropWatch(groupPublishedHomepageDrops(published).flatMap(group=>group.drops),now,homepageShelfCapacity,homepageFeaturedMix));
  const activeIds=new Set(active.map(drop=>drop.id));
  const nowMs=now.getTime();
  const nextLaunchAt=[
    ...groups.flatMap(group=>group.drops.map(dropwatchLaunchExpiry)),
    ...active.map(activeDropWatchExpiry),
  ].reduce<number|null>((next,expiry)=>expiry!==null&&expiry>nowMs&&(next===null||expiry<next)?expiry:next,null);
  const recent=groups.flatMap(group=>group.drops.filter(drop=>homepageReleaseHasLaunched(drop,now))).filter(drop=>!activeIds.has(drop.id));
  const releasedLabel=(drop:ReleaseCardDrop)=>({...drop,homepageReleaseLabel:drop.release_date===today?'Released today':'Released'});
  return <section aria-labelledby="dropwatch-heading" className="space-y-3 border-t border-[#006BB6] pt-5 sm:pt-6">
    <DropWatchCalendarRefresh initialDay={today} nextLaunchAt={nextLaunchAt}/>
    <DropWatchDisclosure calendarLink={<Link href="/releases" className="inline-flex min-h-11 items-center rounded-lg border border-[#F58426] px-3 py-2 text-xs font-bold text-[#ffac63] hover:bg-[#3b2516] sm:text-sm">Full Release Calendar <span aria-hidden="true" className="ml-2">↗</span></Link>}>
    {!error||published.length>0?<div className="space-y-5">
      {active.length>0&&<section className="space-y-2" aria-label="Active upcoming releases">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-extrabold sm:text-lg">Up Next</h3>
          <Link className={shelfLinkClass} href="/releases">View Full Calendar <span aria-hidden="true">→</span></Link>
        </div>
        <ReleaseGrid drops={active.map(drop=>homepageReleaseHasLaunched(drop,now)?releasedLabel(drop):drop)} compact postReleaseGrace shelfLabel="Swipe or scroll through featured upcoming releases"/>
      </section>}
      {groups.map(group=>({...group,drops:group.drops.filter(drop=>!activeIds.has(drop.id)&&!homepageReleaseHasLaunched(drop,now))}))
        .filter(group=>group.drops.length>0).map(group=><section key={group.slug||group.label} className="space-y-2" aria-label={group.label+' New Releases'}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-extrabold sm:text-lg">{group.label} New Releases</h3>
          <Link className={shelfLinkClass} href={group.slug?'/releases/'+group.slug:'/releases'}>View All {group.slug?group.label:'Releases'} <span aria-hidden="true">→</span></Link>
        </div>
        <ReleaseGrid drops={group.drops} compact shelfLabel={group.label+' releases, swipe or scroll'}/>
      </section>)}
      {recent.length>0&&<section className="space-y-2" aria-label="Recent Releases">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-extrabold sm:text-lg">Recent Releases</h3>
          <Link className={shelfLinkClass} href={'/releases?year='+today.slice(0,4)+'&month='+Number(today.slice(5,7))}>View Release Archive <span aria-hidden="true">→</span></Link>
        </div>
        <ReleaseGrid drops={sortHomepageChronological(recent).reverse().map(releasedLabel)}
          compact keepLaunchDay shelfLabel="Swipe or scroll through recent releases"/>
      </section>}
      {!active.length&&!groups.some(group=>group.drops.length)&&!recent.length&&
        <p className="text-sm text-zinc-300">No published dated releases are available at this time. Check the full calendar and the separately labeled reported releases.</p>}
      {error&&<p className="text-sm text-zinc-300">Some releases could not load. Try the full release calendar.</p>}
    </div>:<p className="panel text-sm text-zinc-300">Release previews are temporarily unavailable.</p>}
      <DropWatchReportedReleases today={today} visibleSkus={published.map(drop=>drop.style_code_sku)} compact/>
    </DropWatchDisclosure>
  </section>;
}
