import FootwearCommunityFeedback from '@/components/FootwearCommunityFeedback';
import {footwearCommunityEnabled} from '@/lib/footwear-community-environment';
import type {Metadata} from 'next';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {cache} from 'react';
import {BrandReleaseCalendar} from '@/components/DropWatchCalendar';
import {calendarBrandBySlug,calendarBrandForName,calendarYear,easternCalendarDay,homepageReleaseHasLaunched} from '@/lib/dropwatch-calendar';
import DropWatchEmailFollow from '@/components/DropWatchEmailFollow';
import {emailAlertsConfigured} from '@/lib/dropwatch-email';
import ReleaseWhereToBuy from '@/components/ReleaseWhereToBuy';
import DropWatchReleaseActions from '@/components/DropWatchReleaseActions';
import DropWatchFollow from '@/components/DropWatchFollow';
import {ReleaseBadge,ReleasePhoto,ReleaseTiming} from '@/components/DropWatch';
import ShoeSizeGuide from '@/components/ShoeSizeGuide';
import {findPublicDrop,findPublicReleaseSizing} from '@/lib/dropwatch-public';
import {directDropDestination,directDropLaunchOpen} from '@/lib/directdrop';
import {getDirectDropOffers,getDropWatchMatches} from '@/lib/dropwatch-matches';
import {dollars} from '@/lib/market';
import {configured,db} from '@/lib/server';

const readDrop=cache(async (id:string)=>{
  if(!configured())return null;
  return findPublicDrop(await db(),id);
});

export async function generateMetadata({params}:PageProps<'/releases/[id]'>):Promise<Metadata>{
  const {id}=await params;
  const brand=calendarBrandBySlug(id);
  if(brand)return {
    title:brand.label+' Release Calendar | SoldKicks DropWatch',
    description:'Explore '+brand.label+' sneaker launches by month and year, including U.S. dates and retail prices.',
    alternates:{canonical:'/releases/'+brand.slug},
  };
  const drop=await readDrop(id);
  if(!drop)return {};
  return {
    title:[drop.brand,drop.model_name,drop.colorway].filter(Boolean).join(' ')+' Release',
    description:'See the U.S. launch date, retail price, and matching marketplace listings on SoldKicks DropWatch.',
    alternates:{canonical:'/releases/'+drop.id},
    ...(drop.imageUrl?{openGraph:{images:[drop.imageUrl]}}:{}),
  };
}

export default async function ReleaseDetail({params,searchParams}:PageProps<'/releases/[id]'>){
  const {id}=await params;
  const brand=calendarBrandBySlug(id);
  if(brand)return <BrandReleaseCalendar brand={brand} params={await searchParams}/>;
  const drop=await readDrop(id);
  if(!drop)notFound();
  const releaseBrand=calendarBrandForName(drop.brand);
  const now=new Date();
  const mayFollow=drop.release_at?Date.parse(drop.release_at)>now.getTime():
    !drop.release_date||drop.release_date>=easternCalendarDay(now);
  const year=drop.release_date?.slice(0,4)??String(calendarYear());
  const brandCalendar=releaseBrand?'/releases/'+releaseBrand.slug+'?year='+year:null;
  const client=await db();
  const [matches,releaseSizing]=await Promise.all([
    getDropWatchMatches(client,drop.brand,drop.style_code_sku).catch(()=>null),
    findPublicReleaseSizing(client,drop).catch(()=>null),
  ]);
  const offers=await getDirectDropOffers(matches).catch(()=>null);
  const purchase=directDropDestination(drop,offers,directDropLaunchOpen(drop,now,easternCalendarDay(now)));
  const listings=matches?.listings??[];
  const inStock=new Set(offers?.map(offer=>offer.id));
  const orderedListings=[...listings].sort((a,b)=>Number(inStock.has(b.id))-Number(inStock.has(a.id)));
  return <article className="space-y-6">
    <nav aria-label="DropWatch navigation" className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
      <Link href="/releases" className="underline underline-offset-4">← Release calendar</Link>
      {releaseBrand&&<Link href={'/releases/'+releaseBrand.slug} className="underline underline-offset-4">{releaseBrand.label} calendar</Link>}
      <Link href="/releases/alerts" className="underline underline-offset-4">My Drop Alerts</Link>
    </nav>
    <header className="grid overflow-hidden rounded-2xl border border-[#006BB6] bg-[#0b233b] md:grid-cols-2">
      <ReleasePhoto drop={drop}/>
      <div className="flex min-w-0 flex-col justify-center gap-4 p-5 sm:p-8">
        <div className="flex flex-wrap items-center gap-2">
          <ReleaseBadge drop={drop}/>
          {drop.featured&&<span className="text-xs font-bold uppercase text-[#ffac63]">Featured</span>}
        </div>
        <div>
          <p className="mb-1 text-sm font-bold uppercase tracking-wider text-[#ffac63]">{drop.brand}</p>
          <h1 className="text-3xl leading-tight wrap-break-word sm:text-5xl">{drop.model_name}</h1>
          {drop.colorway&&<p className="mt-2 font-semibold text-blue-100 wrap-break-word">{drop.colorway}</p>}
        </div>
        <div>
          <ReleaseTiming drop={drop}/>
          {drop.release_changed_at&&<p className="mt-1 text-xs text-zinc-300">Launch date or time updated {new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeZone:'America/New_York'}).format(new Date(drop.release_changed_at))}.</p>}
          {drop.status==='rumored'&&<p className="mt-1 text-xs text-zinc-300">This date is not official and may change.</p>}
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
          {drop.style_code_sku&&<div><dt className="text-zinc-300">Style code / SKU</dt><dd className="font-bold">{drop.style_code_sku}</dd></div>}
          <div><dt className="text-zinc-300">U.S. retail price</dt><dd className="font-bold">{drop.retail_price_cents!==null?dollars(drop.retail_price_cents):'Not announced'}</dd></div>
        </dl>
        {purchase&&(purchase.kind==='soldkicks'
          ?<Link className="button primary w-fit" href={purchase.url}>{purchase.label}</Link>
          :<a className="button primary w-fit" href={purchase.url} target="_blank" rel="noopener noreferrer">{purchase.label} ↗</a>)}
      </div>
    </header>
    {releaseSizing&&<section aria-label="Men’s and Women’s versions" className="space-y-2">
      <div className="inline-flex flex-wrap gap-1 rounded-xl border border-[#006BB6]/50 p-1">
        {([['Men’s',releaseSizing.mens],['Women’s',releaseSizing.womens]] as const).map(([label,version])=>
          <Link key={version.id} href={'/releases/'+version.id} aria-current={version.id===drop.id?'page':undefined}
            className={'button min-h-10 '+(version.id===drop.id?'primary':'')}>{label}</Link>)}
      </div>
      <p className="muted text-xs">Choose a version to see its own style code and any matching listings.</p>
    </section>}
    <ShoeSizeGuide brand={drop.brand}/>
    {footwearCommunityEnabled()&&<FootwearCommunityFeedback kind="release" id={drop.id}/>}
    <section aria-labelledby="shop-release" className="panel space-y-4">
      <h2 id="shop-release">SoldKicks Marketplace</h2>
      <DropWatchReleaseActions drop={drop} detail released={drop.status==='confirmed'&&homepageReleaseHasLaunched(drop,now)}/>
      {matches?.catalogMatch&&<p className="text-sm text-blue-200">Matched to the SmartScan™ catalog by style code.</p>}
      {!matches?<p className="text-sm text-zinc-300">Marketplace matches are temporarily unavailable.</p>
        :matches.listings.length===0?<p className="text-sm text-zinc-300">No active marketplace listings match this style code yet.</p>
        :<ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{orderedListings.map(listing=>
          <li key={listing.id} className="min-w-0 rounded-xl border border-[#006BB6] bg-[#0b233b] p-4">
            <p className="font-bold">{listing.size_system??'US'} {listing.us_size} · {dollars(listing.price_cents)}</p>
            <p className="mb-2 text-xs text-blue-200">{inStock.has(listing.id)?'Buy now · In stock':listing.listing_type==='timed_auction'?'Timed auction':'Marketplace listing'}</p>
            <Link href={'/marketplace?listing='+listing.id} className="button">Open listing <span aria-hidden="true" className="ml-2">↗</span></Link>
          </li>)}</ul>}
    </section>
    <ReleaseWhereToBuy/>
    <section aria-labelledby="drop-alerts" className="panel space-y-3">
      <h2 id="drop-alerts">Get drop alerts</h2>
      <p className="text-sm text-zinc-300">Follow this sneaker, this brand, or SoldKicks for reminders across all brands.</p>
      <div className="flex flex-wrap items-start gap-3">
        {mayFollow&&drop.status==='confirmed'&&drop.release_date&&
          <DropWatchEmailFollow releaseId={drop.id} enabled={emailAlertsConfigured()} timed={Boolean(drop.release_at)}/>}
        {mayFollow&&<DropWatchFollow kind="release" target={drop.id}/>}
        <DropWatchFollow kind="brand" target={drop.brand}/>
        <DropWatchFollow kind="site" target="soldkicks"/>
      </div>
    </section>
    {brandCalendar&&releaseBrand&&<Link className="button" href={brandCalendar}>View All {year} {releaseBrand.label} Releases <span aria-hidden="true" className="ml-2">→</span></Link>}
  </article>;
}
