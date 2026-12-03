import type {Metadata} from 'next';
import {Suspense} from 'react';
import DropNews from '@/components/DropNews';
import Link from 'next/link';
import LiveFeed from '@/components/LiveFeed';
import {loadLiveFeed,type LiveFeedRoom} from '@/lib/live-feed';
import Feed from '@/components/Feed';
import {configured,db,viewer} from '@/lib/server';
import {listingFields,type Listing} from '@/lib/market';

export const metadata: Metadata = {alternates:{canonical:'https://soldkicks.com/'},openGraph:{url:'https://soldkicks.com/',siteName:'SoldKicks',type:'website',title:'SoldKicks | Sneaker Marketplace',description:'Buy, sell, bid and discover live sneaker auctions.',images:[{url:'https://soldkicks.com/sold-kicks-mark.webp?v=2',alt:'SoldKicks'}]}};

export default async function Home(){
  const enabled=configured();
  const user=await viewer();
  let listings:Listing[]=[];
  let rooms:LiveFeedRoom[]=[];
  let error=false;
  if(enabled){
    const client=await db();
    const [items,live]=await Promise.all([
      (async()=>{
        const unique=new Map<string,Listing>();
        for(let offset=0;;offset+=100){
          const {data,error}=await client.from('sneaker_listings').select(listingFields).eq('status','active').eq('listing_type','buy_now').order('created_at',{ascending:false}).order('id').range(offset,offset+99);
          if(error)return {data:Array.from(unique.values()),error};
          for(const item of data as unknown as Listing[]){
            if(!unique.has(item.seller_id))unique.set(item.seller_id,item);
          }
          if(data.length<100)break;
        }
        return {data:Array.from(unique.values()),error:null};
      })(),
      loadLiveFeed(client,true).catch(()=>null),
    ]);
    listings=(items.data??[]) as unknown as Listing[];
    rooms=live??[];
    error=!!(items.error||!live);
  }
  return <div className="space-y-9">
    <section className="market-hero">
      <h1>Find your <em>next pair.</em></h1>
      <p>Buy. Sell. Bid. Go Live. Discover sneakers, build your audience, chat with buyers and showcase your inventory through fixed-price listings and live auctions.</p><p>Free early-access registration and no monthly membership fee. Eligible sellers can earn from completed sales once payments launch. Transaction fees and future paid features may apply.</p><Link href="/faq" className="underline">Explore benefits and fees</Link>
      <Link href="/marketplace" className="button primary">Shop sneakers <span aria-hidden="true" className="ml-3">↗</span></Link>
    </section>
    
    {!enabled&&<p className="panel muted">The marketplace is awaiting its Supabase connection.</p>}
    {error&&<p role="alert">Some marketplace data is temporarily unavailable.</p>}
    <LiveFeed initial={rooms} enabled={enabled} spotlight/>
    <Feed initial={listings} userId={user?.id??null} enabled={enabled}/>
    <Suspense fallback={null}><DropNews/></Suspense>
  </div>;
}
