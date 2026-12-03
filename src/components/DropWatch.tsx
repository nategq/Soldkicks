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

export function ReleaseGrid({drops,compact=false}:{drops:DisplayDrop[];compact?:boolean}){
  return <ul className={compact?'grid grid-cols-2 gap-2 sm:gap-4 xl:grid-cols-4':'grid gap-4 sm:grid-cols-2 xl:grid-cols-4'}>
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

export default async function DropWatch(){
  const {drops,error}=await listPublicDrops({featuredFirst:true,limit:4});
  return <section aria-labelledby="dropwatch-heading" className="space-y-4 border-t border-[#006BB6] pt-8">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="mb-1 text-xs font-black uppercase tracking-[0.17em] text-[#ffac63]">SoldKicks DropWatch™</p>
        <h2 id="dropwatch-heading">Upcoming Drops</h2>
        <p className="mt-1 text-sm text-zinc-300">Track sneaker launches and see what’s coming next.</p>
      </div>
      <Link href="/releases" className="button primary">View Full Release Calendar <span aria-hidden="true" className="ml-2">↗</span></Link>
    </div>
    {drops.length>0?<ReleaseGrid drops={drops} compact/>:<p className="panel text-sm text-zinc-300">{error?'Release previews are temporarily unavailable.':'No upcoming drops are listed yet.'}</p>}
  </section>;
}
