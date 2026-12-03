import type {Metadata} from 'next';
import Link from 'next/link';
import {BrandPills} from '@/components/DropWatchCalendar';
import {ReleaseGrid} from '@/components/DropWatch';
import {listPublicDrops} from '@/lib/dropwatch-public';

export const metadata:Metadata={
  title:'DropWatch™ Release Calendar',
  description:'Track confirmed and rumored U.S. sneaker launch dates, retail prices, and release alerts with SoldKicks DropWatch.',
  alternates:{canonical:'/releases'},
};

export default async function Releases({searchParams}:PageProps<'/releases'>){
  const params=await searchParams;
  const past=params.view==='past';
  const page=Math.min(10000,Math.max(1,typeof params.page==='string'?Number.parseInt(params.page,10)||1:1));
  const limit=48;
  const {drops,error,more}=await listPublicDrops({past,limit,offset:(page-1)*limit});
  const pageHref=(n:number)=>'/releases?'+new URLSearchParams({...(past?{view:'past'}:{}),page:String(n)});
  return <section className="space-y-6" aria-labelledby="calendar-heading">
    <header className="space-y-3 rounded-2xl border border-[#006BB6] bg-gradient-to-br from-[#081c31] via-[#103e64] to-[#006BB6] p-5 sm:p-8">
      <p className="text-xs font-black uppercase tracking-[0.2em] text-[#ffac63]">SoldKicks DropWatch™</p>
      <h1 id="calendar-heading" className="text-3xl sm:text-5xl">Sneaker Release Calendar</h1>
      <p className="max-w-xl text-sm text-blue-50 sm:text-base">Track U.S. sneaker releases. Confirmed dates are based on official announcements; rumored dates may change.</p>
      <Link href="/releases/alerts" className="button">My Drop Alerts</Link>
    </header>
    <BrandPills/>
    <nav aria-label="Release calendar views" className="flex flex-wrap gap-2">
      <Link href="/releases" className={'button'+(!past?' primary':'')} aria-current={!past?'page':undefined}>Upcoming drops</Link>
      <Link href="/releases?view=past" className={'button'+(past?' primary':'')} aria-current={past?'page':undefined}>Past dates</Link>
    </nav>
    <h2>{past?'Past release dates':'Upcoming release dates'}</h2>
    {error?<p role="status" className="panel">The release calendar is temporarily unavailable.</p>
      :drops.length?<ReleaseGrid drops={drops}/>
      :<p className="panel">{page>1?'No more results on this page.':past?'No past drops are listed yet.':'No upcoming drops are listed yet.'}</p>}
    {(page>1||more)&&<nav aria-label="Calendar pagination" className="flex flex-wrap items-center gap-3">
      {page>1&&<Link className="button" href={pageHref(page-1)}>Previous page</Link>}
      <span className="text-sm text-zinc-300">Page {page}</span>
      {more&&<Link className="button" href={pageHref(page+1)}>Next page</Link>}
    </nav>}
  </section>;
}
