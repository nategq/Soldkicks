/* Community-only import: start */
import Community from '@/components/Community';
import {communityPreviewEnabled} from '@/lib/community-environment';
/* Community-only import: end */
import type {Metadata} from 'next';
import {Suspense} from 'react';
import DropNews from '@/components/DropNews';
import DropWatch from '@/components/DropWatch';
import Link from 'next/link';
import {footwearLibraryEnabled,footwearLibraryPath} from '@/lib/footwear-library-rollout';
import LiveFeed from '@/components/LiveFeed';
import {loadLiveFeed,type LiveFeedPage} from '@/lib/live-feed';
import HomeSneakers from '@/components/HomeSneakers';
import {independentSellerOnboardingEnabled} from '@/lib/seller-country';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import {defaultFeedPreference,loadBuyerFeedPreference} from '@/lib/buyer-feed';
import {configured,db,viewer} from '@/lib/server';
import {homePageSize,homeSneakers,type HomeSneaker} from '@/lib/inventory-feed';

export const metadata: Metadata = {alternates:{canonical:'https://soldkicks.com/'},openGraph:{url:'https://soldkicks.com/',siteName:'SoldKicks',type:'website',title:'SoldKicks | Sneaker Marketplace',description:'Buy, sell, bid and discover live sneaker auctions.',images:[{url:'https://soldkicks.com/sold-kicks-mark.webp?v=2',alt:'SoldKicks'}]}};

export default async function Home(){
  const enabled=configured();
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
  return <div className="space-y-9">
    <section className="market-hero">
      <h1>Find your <em>next pair.</em></h1>
      <p>Buy, sell, and bid on sneakers in real-time live rooms, peer-to-peer storefronts, and SoldKicks Official Drops.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Link href="/marketplace" className="button primary">Shop sneakers <span aria-hidden="true" className="ml-3">↗</span></Link>
        <Link href="/scan" className="button min-h-11 border-[#F58426]/65 hover:border-[#F58426]">SoldKicks SmartScan™ (Free)</Link>
      </div>
      <nav aria-label="Footwear discovery" className="mt-2 flex flex-wrap gap-x-4">
        {footwearLibraryEnabled()&&<Link href={footwearLibraryPath} className="inline-flex min-h-11 items-center text-sm font-semibold underline decoration-[#F58426]/70 underline-offset-4">Footwear Library™</Link>}
        <a href="#dropwatch" className="inline-flex min-h-11 items-center text-sm font-semibold underline decoration-[#F58426]/70 underline-offset-4">DropWatch™</a>
      </nav>
      <details className="mt-3 max-w-lg text-sm text-[#e3eef8]">
        <summary className="w-fit cursor-pointer rounded-sm py-2 font-medium underline decoration-white/40 underline-offset-4 marker:text-[#F58426] hover:decoration-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426]">
          See what you can do on SoldKicks
        </summary>
        <ul className="mb-0 mt-2 list-disc space-y-1.5 pl-5 marker:text-[#F58426]">
          <li><strong>Marketplace &amp; live rooms:</strong> Shop listings, watch auctions, or sell your own pairs.</li>
          <li><strong>SoldKicks SmartScan™:</strong> Scan. Identify. Discover. Identify sneakers and boots with your camera, no account needed.</li>
          <li><strong>DropWatch™:</strong> Browse upcoming releases and follow drops for email reminders.</li>
          <li><strong>SoldKicks Mail:</strong> After signup, claim an optional @soldkicks.com address. Use your dashboard inbox or forward copies to your personal email.</li>
        </ul>
      </details>
    </section>
    
    {!enabled&&<p className="panel muted">The marketplace is awaiting its Supabase connection.</p>}
    {error&&<p role="alert">Some marketplace data is temporarily unavailable.</p>}
    <LiveFeed initial={rooms} enabled={enabled} spotlight/>
    <HomeSneakers initial={official} enabled={enabled} official preference={preference}/>
    {!independentSellerOnboardingEnabled(process.env)&&<section id="top-seller-drops" aria-labelledby="top-seller-drops-heading" className="space-y-3">
      <h2 id="top-seller-drops-heading">Top Seller Drops</h2>
      <div className="panel flex flex-wrap items-center justify-between gap-3 border-[#F58426]/40">
        <div className="space-y-1">
          <p className="font-semibold">Seller Onboarding Opening Soon (7% Fee)</p>
          <p className="muted text-sm">Independent seller onboarding is pending Stripe Connect approval. Payment processing fees are separate.</p>
        </div>
        <Link href="/seller-guide" className="button min-h-11">Seller Guide <span aria-hidden="true">↗</span></Link>
      </div>
    </section>}
    <HomeSneakers initial={listings} enabled={enabled} preference={preference}/>
    <div id="dropwatch" className="scroll-mt-32"><Suspense fallback={null}><DropWatch/></Suspense></div>
    {/* Approved homepage Footwear Library section: start */}
    {footwearLibraryEnabled()&&<section id="footwear-library" aria-labelledby="footwear-library-heading" className="space-y-3">
      <h2 id="footwear-library-heading">Footwear Library™</h2>
      <div className="panel flex flex-wrap items-center justify-between gap-3 border-[#F58426]/40">
        <p className="muted text-sm">Explore verified footwear by brand, model, or style code.</p>
        <Link href={footwearLibraryPath} className="button min-h-11">Explore Footwear Library <span aria-hidden="true">↗</span></Link>
      </div>
    </section>}
    {/* Approved homepage Footwear Library section: end */}
    <Suspense fallback={null}><DropNews/></Suspense>
    {/* Community-only section: start */}
    {communityPreviewEnabled()&&await viewer()&&<Community/>}
    {/* Community-only section: end */}
  </div>;
}
