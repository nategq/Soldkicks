import type {Metadata} from 'next';
import {Suspense} from 'react';
import DropNews from '@/components/DropNews';
import Link from 'next/link';
import Feed from '@/components/Feed';
import {configured,db,viewer} from '@/lib/server';
import {listingFields,type Listing,type Room} from '@/lib/market';

export const metadata: Metadata = {alternates:{canonical:'https://soldkicks.com/'},openGraph:{url:'https://soldkicks.com/',siteName:'SoldKicks',type:'website',title:'SoldKicks | Sneaker Marketplace',description:'Buy, sell, bid and discover live sneaker auctions.'}};

export default async function Home(){
  const enabled=configured();
  const user=await viewer();
  let listings:Listing[]=[];
  let rooms:Room[]=[];
  let error=false;
  if(enabled){
    const client=await db();
    const [items,live]=await Promise.all([
      client.from('sneaker_listings').select(listingFields).eq('status','active').eq('listing_type','buy_now').order('created_at',{ascending:false}).limit(100),
      client.from('live_streams').select('*, pinned:sneaker_listings!live_streams_pinned_listing_id_fkey(photo_urls)').eq('status','live').order('created_at',{ascending:false}).limit(24),
    ]);
    listings=(items.data??[]) as unknown as Listing[];
    rooms=live.data??[];
    error=!!(items.error||live.error);
  }
  return <div className="space-y-9">
    <section className="market-hero">
      <h1>Find your <em>next pair.</em></h1>
      <p>Buy. Sell. Bid. Go Live. Discover sneakers, build your audience, chat with buyers and showcase your inventory through fixed-price listings and live auctions.</p><p>Free early-access registration and no monthly membership fee. Eligible sellers can earn from completed sales once payments launch. Transaction fees and future paid features may apply.</p><Link href="/faq" className="underline">Explore benefits and fees</Link>
      <Link href="/marketplace" className="button primary">Shop sneakers <span aria-hidden="true" className="ml-3">↗</span></Link>
    </section>
    
    {!enabled&&<p className="panel muted">The marketplace is awaiting its Supabase connection.</p>}
    {error&&<p role="alert">Some marketplace data is temporarily unavailable.</p>}
    <Feed initial={listings} initialRooms={rooms} userId={user?.id??null} enabled={enabled}/>
    <Suspense fallback={null}><DropNews/></Suspense>
  </div>;
}
