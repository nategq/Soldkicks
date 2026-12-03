import Image from 'next/image';
import Link from 'next/link';
import {dollars} from '@/lib/market';
import {formatLaunch,listPublicDrops,type DisplayDrop,type PublicDrop} from '@/lib/dropwatch-public';
import DropWatchCountdown from './DropWatchCountdown';

export function ReleasePhoto({drop}:{drop:DisplayDrop}){
  return <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-[#081c31]">
    {drop.imageUrl
      ? <Image unoptimized width={640} height={480} src={drop.imageUrl} alt={[drop.brand,drop.model_name,drop.colorway].filter(Boolean).join(' ')}
          className="h-full w-full object-contain"/>
      : <div className="space-y-2 p-6 text-center">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" className="mx-auto size-10 text-[#ffac63]">
            <path strokeLinecap="round" strokeLinejoin="round" d="m2.5 15.5 1.8-3 4 1 2.7-6 3 1.5 3 4.5 4 1.3.5 3.2H2.5zm9.8-5.2-2 .7m3.3 1.3-2.1.7M3 16.3h18"/>
          </svg>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-200">DropWatch</p>
        </div>}
  </div>;
}

export function ReleaseBadge({drop}:{drop:Pick<PublicDrop,'status'>}){
  return drop.status==='confirmed'
    ? <span className="w-fit rounded-full border border-blue-300/60 bg-[#103e64] px-2.5 py-1 text-xs font-semibold text-white">Confirmed</span>
    : <span className="w-fit rounded-full border border-orange-300/60 bg-[#3b2516] px-2.5 py-1 text-xs font-semibold text-orange-200">Rumored / Unconfirmed</span>;
}

export function ReleaseTiming({drop}:{drop:PublicDrop}){
  const eligible=drop.status==='confirmed'&&drop.release_at;
  const dateTime=eligible||drop.release_date;
  return <div className="space-y-0.5">
    {dateTime?<time className="block text-sm text-blue-100" dateTime={dateTime}>{formatLaunch(drop)}</time>
      :<p className="text-sm text-blue-100">{formatLaunch(drop)}</p>}
    {eligible?<DropWatchCountdown launch={eligible}/>:drop.status==='confirmed'&&drop.release_date?
      <p className="text-xs text-zinc-300">Launch time not announced</p>:null}
  </div>;
}

function CompactReleaseCard({drop}:{drop:DisplayDrop}){
  const price=drop.retail_price_cents!==null?dollars(drop.retail_price_cents):null;
  return <Link href={'/releases/'+drop.id} className="grid h-full min-w-0 grid-cols-[3rem_minmax(0,1fr)] overflow-hidden rounded-xl border border-[#006BB6] bg-[#0b233b] transition-colors hover:border-[#F58426] sm:grid-cols-[4.75rem_minmax(0,1fr)] lg:grid-cols-[5.5rem_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
    <div className="relative flex min-h-20 items-center justify-center overflow-hidden bg-[#081c31]">
      {drop.imageUrl
        ? <Image unoptimized width={256} height={160} src={drop.imageUrl} alt={[drop.brand,drop.model_name,drop.colorway].filter(Boolean).join(' ')}
            className="absolute inset-0 h-full w-full object-contain" sizes="(min-width: 1280px) 150px, (min-width: 640px) 90px, 48px"/>
        : <span className="text-blue-200"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="3"/><path d="m4 16 5-5 3 3 2-2 6 6"/>
        </svg><span className="sr-only">Product photo not available</span></span>}
    </div>
    <div className="min-w-0 space-y-1 px-2 py-2 sm:p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold leading-tight">
        <span className="uppercase tracking-wide text-blue-100">{drop.brand}</span>
        <span className={drop.status==='confirmed'?'text-blue-200':'text-[#ffac63]'}>{drop.status==='confirmed'?'Confirmed':'Unconfirmed'}</span>
      </div>
      <h3 className="line-clamp-2 text-sm font-extrabold leading-snug wrap-break-word">{drop.model_name}</h3>
      {drop.colorway&&<p className="hidden truncate text-xs text-zinc-300 sm:block">{drop.colorway}</p>}
      <div className="flex flex-wrap justify-between gap-x-2 text-xs text-blue-100">
        <time dateTime={drop.release_date??undefined}>{drop.release_date?new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric'}).format(new Date(drop.release_date)):'Date TBD'}</time>
        {price&&<span>{price}</span>}
      </div>
      {drop.status==='confirmed'&&drop.release_at&&<DropWatchCountdown launch={drop.release_at} compact/>}
    </div>
  </Link>;
}

export function ReleaseGrid({drops,compact=false}:{drops:DisplayDrop[];compact?:boolean}){
  if(compact)return <ul className="grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3">
    {drops.map(drop=><li key={drop.id} className="min-w-0"><CompactReleaseCard drop={drop}/></li>)}
  </ul>;
  return <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    {drops.map(drop=><li key={drop.id} className="min-w-0">
      <Link href={'/releases/'+drop.id} className="block h-full overflow-hidden rounded-2xl border border-[#006BB6] bg-[#0b233b] transition-colors hover:border-[#F58426]">
        <ReleasePhoto drop={drop}/>
        <div className="space-y-3 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2"><ReleaseBadge drop={drop}/>{drop.featured&&<span className="text-xs font-semibold uppercase text-[#ffac63]">Featured</span>}</div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-200">{drop.brand}</p>
            <h3 className="mt-1 text-lg font-extrabold leading-tight wrap-break-word">{drop.model_name}</h3>
            {drop.colorway&&<p className="mt-1 text-sm text-zinc-300 wrap-break-word">{drop.colorway}</p>}
          </div>
          <ReleaseTiming drop={drop}/>
          <p className="text-xs text-zinc-300 wrap-break-word">{[drop.style_code_sku,drop.retail_price_cents!==null?dollars(drop.retail_price_cents)+' US retail':null].filter(Boolean).join(' · ')}</p>
        </div>
      </Link>
    </li>)}
  </ul>;
}

function homeDrops(candidates:DisplayDrop[]){
  // Honor manual priority first, then give brands a turn before repeating one.
  const selected=candidates.filter(drop=>drop.featured).slice(0,6);
  const brands=new Set(selected.map(drop=>drop.brand.trim().toLowerCase()));
  const remaining=candidates.filter(drop=>!drop.featured);
  for(const drop of remaining){
    if(selected.length===6)break;
    const brand=drop.brand.trim().toLowerCase();
    if(!brands.has(brand)){
      selected.push(drop);
      brands.add(brand);
    }
  }
  for(const drop of remaining){
    if(selected.length===6)break;
    if(!selected.some(existing=>existing.id===drop.id))selected.push(drop);
  }
  return selected;
}

export default async function DropWatch(){
  const {drops:candidates,error}=await listPublicDrops({featuredFirst:true,limit:24});
  const drops=homeDrops(candidates);
  return <section aria-labelledby="dropwatch-heading" className="space-y-3 border-t border-[#006BB6] pt-5 sm:pt-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="mb-1 text-xs font-black uppercase tracking-[0.17em] text-[#ffac63]">SoldKicks DropWatch™</p>
        <h2 id="dropwatch-heading">Upcoming Drops</h2>
      </div>
      <Link href="/releases" className="inline-flex min-h-10 items-center rounded-lg border border-[#F58426] px-3 py-2 text-xs font-bold text-[#ffac63] hover:bg-[#3b2516] sm:text-sm">Full Release Calendar <span aria-hidden="true" className="ml-2">↗</span></Link>
    </div>
    {drops.length>0?<ReleaseGrid drops={drops} compact/>:<p className="panel text-sm text-zinc-300">{error?'Release previews are temporarily unavailable.':'No upcoming drops are listed yet.'}</p>}
  </section>;
}
