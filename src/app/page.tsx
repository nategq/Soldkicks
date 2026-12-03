import type {Metadata} from 'next';
import {Suspense} from 'react';
import DropNews from '@/components/DropNews';
import Link from 'next/link';
import LiveFeed from '@/components/LiveFeed';
import {loadLiveFeed,type LiveFeedPage} from '@/lib/live-feed';
import HomeSneakers from '@/components/HomeSneakers';
import {configured,db} from '@/lib/server';
import {homePageSize,homeSneakers,type HomeSneaker} from '@/lib/inventory-feed';

export const metadata: Metadata = {alternates:{canonical:'https://soldkicks.com/'},openGraph:{url:'https://soldkicks.com/',siteName:'SoldKicks',type:'website',title:'SoldKicks | Sneaker Marketplace',description:'Buy, sell, bid and discover live sneaker auctions.',images:[{url:'https://soldkicks.com/sold-kicks-mark.webp?v=2',alt:'SoldKicks'}]}};

export default async function Home(){
  const enabled=configured();
  let listings:HomeSneaker[]=[];
  let official:HomeSneaker[]=[];
  let rooms:LiveFeedPage={rooms:[],next:null};
  let error=false;
  if(enabled){
    const client=await db();
    const [items,drops,live]=await Promise.allSettled([
      homeSneakers(client,false,homePageSize),
      homeSneakers(client,true,homePageSize),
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
      <p>Welcome to SoldKicks, the peer-to-peer sneaker marketplace and live auction hub. Buy, sell, and bid on sneakers directly with independent sellers, and discover exclusive SoldKicks Official Drops. Find your next everyday pair, bid in a live room, or use SmartScan™ to list sneakers from your own collection faster.</p>
      <p>Free early-access registration and no monthly membership fee. Eligible sellers can earn from completed sales once payments launch. Transaction fees and future paid features may apply.</p>
      <Link href="/faq" className="underline">How SoldKicks works</Link>
      <Link href="/marketplace" className="button primary">Shop sneakers <span aria-hidden="true" className="ml-3">↗</span></Link>
    </section>
    
    {!enabled&&<p className="panel muted">The marketplace is awaiting its Supabase connection.</p>}
    {error&&<p role="alert">Some marketplace data is temporarily unavailable.</p>}
    <LiveFeed initial={rooms} enabled={enabled} spotlight/>
    <HomeSneakers initial={official} enabled={enabled} official/>
    <HomeSneakers initial={listings} enabled={enabled}/>
    <Suspense fallback={null}><DropNews/></Suspense>
  </div>;
}
