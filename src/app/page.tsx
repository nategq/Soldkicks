/* Community-only import: start */
import Community from '@/components/Community';
import {communityEnabled} from '@/lib/community-environment';
/* Community-only import: end */
import type {Metadata} from 'next';
import Image from 'next/image';
import {appShareImage,marketplaceHomeUrl} from '@/lib/app-sharing';
import {Suspense} from 'react';
import DropNews from '@/components/DropNews';
import DropWatch from '@/components/DropWatch';
import Link from 'next/link';
import {footwearLibraryEnabled} from '@/lib/footwear-library-rollout';
import HomeFootwearLibrary,{HomeLibraryShortcut} from '@/components/HomeFootwearLibrary';
import InstallExperience from './get-app/InstallExperience';
import LiveFeed from '@/components/LiveFeed';
import {loadLiveFeed,type LiveFeedPage} from '@/lib/live-feed';
import HomeSneakers from '@/components/HomeSneakers';
import {independentSellerOnboardingEnabled} from '@/lib/seller-country';
import {publicMultiSellerLaunchStatus} from '@/lib/soldkicks-multi-seller-launch-runtime';
import {openSellerSetupPath} from '@/lib/soldkicks-open-seller-onboarding-entry';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import {defaultFeedPreference,loadBuyerFeedPreference} from '@/lib/buyer-feed';
import {configured,db,viewer} from '@/lib/server';
import {homepageBrands,homePageSize,homeSneakers,type HomeSneaker} from '@/lib/inventory-feed';
import {homepageBrandHref,homepageBudgetHref,marketplaceServerSearchEnabled} from '@/lib/homepage-brand-links.mjs';

const homeTitle='Sneaker Marketplace & Independent Sneaker Shops | SoldKicks';
const homeDescription='Discover new and pre-owned sneakers from independent sellers and boutiques. Browse listings, follow releases and explore the SoldKicks footwear catalog.';
export const metadata: Metadata = {
  title:{absolute:homeTitle},
  description:homeDescription,
  alternates:{canonical:marketplaceHomeUrl+'/'},
  twitter:{card:'summary_large_image',title:homeTitle,description:homeDescription,images:[appShareImage]},
  openGraph:{url:marketplaceHomeUrl+'/',siteName:'SoldKicks',type:'website',title:homeTitle,description:homeDescription,images:[appShareImage]},
};

export default async function Home(){
  const enabled=configured();
  const launchStatus=publicMultiSellerLaunchStatus();
  let listings:HomeSneaker[]=[];
  let official:HomeSneaker[]=[];
  let rooms:LiveFeedPage={rooms:[],next:null};
  let error=false;
  let preference=defaultFeedPreference;
  if(enabled){
    const client=await db();
    if(buyerDashboardPreview()&&await viewer()) preference=(await loadBuyerFeedPreference(client)).preference;
    const [items,drops,live]=await Promise.allSettled([
      homeSneakers(client,false,homePageSize,undefined,preference),
      homeSneakers(client,true,homePageSize,undefined,preference),
      loadLiveFeed(client),
    ]);
    if(items.status==='fulfilled') listings=items.value;
    if(drops.status==='fulfilled') official=drops.value;
    if(live.status==='fulfilled') rooms=live.value;
    error=[items,drops,live].some(result=>result.status==='rejected');
  }
  const {sellerOnboarding,liveAuctions}=await launchStatus;
  const serverSearch=marketplaceServerSearchEnabled();
  const publicAuctions=sellerOnboarding||liveAuctions;
  return <div className="space-y-9">
    <script type="application/ld+json">{JSON.stringify({"@context":"https://schema.org","@type":"WebSite",name:"SoldKicks",url:marketplaceHomeUrl+"/"})}</script>
    <section className="market-hero">
      <div className="mb-4 flex items-center gap-[clamp(0.5rem,2vw,1rem)] sm:mb-5">
        <Image src="/sold-kicks-mark.webp" alt="" width={540} height={272} className="h-auto w-[clamp(3rem,14vw,7.5rem)] shrink-0" />
        <span className="text-[length:clamp(1.75rem,6vw,4rem)] font-black leading-none tracking-tight text-[#F58426]">SOLDKICKS</span>
      </div>
      <h1 className="text-white">Find your <em className="!text-white">next pair.</em></h1>
      <p>Shop Official Drops, discover new sneakers, and watch live. Sign in to talk kicks and share pickups with the SoldKicks community.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Link href="/marketplace?shop=official" className="button primary">Shop Drops <span aria-hidden="true" className="ml-3">↗</span></Link>
        <Link href="/scan" className="button min-h-11 border-[#F58426]/65 hover:border-[#F58426]">SoldKicks SmartScan™ (Free)</Link>
      </div>
      <nav aria-label="Footwear discovery" className="mt-2 flex flex-wrap gap-x-4">
        <a href="#dropwatch" className="inline-flex min-h-11 items-center text-sm font-semibold underline decoration-[#F58426]/70 underline-offset-4">New Releases · DropWatch™</a>
        {footwearLibraryEnabled()&&<HomeLibraryShortcut/>}
      </nav>
      <div aria-label="SoldKicks app" role="group" className="mt-3">
        <InstallExperience homepage/>
      </div>
      <details className="mt-3 max-w-lg text-sm text-[#e3eef8]">
        <summary className="w-fit cursor-pointer rounded-sm py-2 font-medium underline decoration-white/40 underline-offset-4 marker:text-[#F58426] hover:decoration-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426]">
          See what you can do on SoldKicks
        </summary>
        <ul className="mb-0 mt-2 list-disc space-y-1.5 pl-5 marker:text-[#F58426]">
          <li><strong>Sneaker community:</strong> Watch live rooms, browse timed auctions, and find your next pair. Sign in to talk kicks and share pickups in Community Chat. Verified sellers can customize their storefront, host a live room, or create listings where enabled. Independent sellers can sign up, connect Stripe, and host live auctions with a 7% platform fee.</li>
          <li><strong>SoldKicks SmartScan™:</strong> Scan. Identify. Discover. Identify sneakers and boots with your camera, no account needed.</li>
          <li><strong>DropWatch™:</strong> Browse upcoming releases and follow drops for email reminders.</li>
          <li><strong>SoldKicks Mail:</strong> After signup, claim an optional @soldkicks.com address. Use your dashboard inbox or forward copies to your personal email.</li>
        </ul>
      </details>
    </section>
    
    {!enabled&&<p className="panel muted">The marketplace is awaiting its Supabase connection.</p>}
    {error&&<p role="alert">Some marketplace data is temporarily unavailable.</p>}
    {/* Community-only section: start */}
    {communityEnabled()&&await viewer()&&<Community/>}
    {/* Community-only section: end */}
    <LiveFeed initial={rooms} enabled={enabled} spotlight/>
    <HomeSneakers initial={official} enabled={enabled} official preference={preference}/>
    <HomeSneakers initial={listings} enabled={enabled} preference={preference}/>
    <div id="dropwatch" className="scroll-mt-32"><Suspense fallback={null}><DropWatch/></Suspense></div>
    <nav id="browse-by-brand" aria-label="Browse by brand or price" className="min-w-0 space-y-2">
      <h2>Find your favorites</h2>
      <div className="flex max-w-full gap-2 overflow-x-auto p-1 pb-2 sm:flex-wrap" tabIndex={0}>
        {homepageBrands.map(brand=><Link key={brand} href={homepageBrandHref(brand,serverSearch)} className="button min-h-11 shrink-0 whitespace-nowrap">{brand}</Link>)}
        <Link href={homepageBudgetHref(serverSearch)} className="button min-h-11 shrink-0 whitespace-nowrap">Under $150</Link>
        <Link href="/auctions?sort=ending" className="button min-h-11 shrink-0 whitespace-nowrap">Ending Soon</Link>
      </div>
    </nav>
    <section aria-labelledby="home-seller-tools-title" className="panel flex min-w-0 flex-wrap items-center justify-between gap-3 border-[#006BB6]/70">
      <div className="min-w-0">
        <h2 id="home-seller-tools-title">SmartScan™ &amp; Seller Tools</h2>
        <p className="muted text-sm">Identify sneakers and box barcodes, then find the tools to list and manage your stock.</p>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Link href="/scan" className="button min-h-11">Open SmartScan™</Link>
        <Link href="/seller-tools" className="button min-h-11">Explore Seller Tools</Link>
      </div>
    </section>
    {publicAuctions?<section id="top-seller-drops" aria-labelledby="top-seller-drops-heading" className="space-y-3">
      <h2 id="top-seller-drops-heading">{liveAuctions?'Live Auctions':'Seller Onboarding'}</h2>
      <div className="panel flex flex-wrap items-center gap-3 border-[#F58426]/40">
        {sellerOnboarding&&<a href={openSellerSetupPath} className="button primary min-h-11">Start Selling</a>}
        {liveAuctions&&<>
          <Link href="/sell/studio" className="button min-h-11">Host Live Auctions</Link>
          <Link href="/live-rooms" className="button min-h-11">Join Live Auctions</Link>
        </>}
      </div>
    </section>:!independentSellerOnboardingEnabled(process.env)&&<section id="top-seller-drops" aria-labelledby="top-seller-drops-heading" className="space-y-3">
      <h2 id="top-seller-drops-heading">Top Seller Drops</h2>
      <div className="panel flex flex-wrap items-center justify-between gap-3 border-[#F58426]/40">
        <div className="space-y-1">
          <p className="font-semibold">Seller Onboarding Opening Soon (Planned 7% Fee)</p>
          <p className="muted text-sm">Public seller onboarding and independent checkout are not open yet. Private seller verification is underway. Payment processing fees are separate.</p>
        </div>
        <Link href="/seller-guide" className="button min-h-11">Seller Guide <span aria-hidden="true">↗</span></Link>
      </div>
    </section>}
    {/* Approved homepage Footwear Library section: start */}
    {footwearLibraryEnabled()&&<HomeFootwearLibrary/>}
    {/* Approved homepage Footwear Library section: end */}
    <Suspense fallback={null}><DropNews/></Suspense>
  </div>;
}
