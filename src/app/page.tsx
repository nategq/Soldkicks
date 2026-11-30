import {Suspense} from 'react';
import DropNews from '@/components/DropNews';
import Link from 'next/link';
import Feed from '@/components/Feed';
import {configured,db,viewer} from '@/lib/server';
import {listingFields,type Listing,type Room} from '@/lib/market';

export default async function Home(){
  const enabled=configured();
  const user=await viewer();
  let listings:Listing[]=[];
  let rooms:Room[]=[];
  let error=false;
  if(enabled){
    const client=await db();
    const [items,live]=await Promise.all([
      client.from('sneaker_listings').select(listingFields).eq('status','active').order('created_at',{ascending:false}).limit(100),
      client.from('live_streams').select('*').eq('status','live').order('created_at',{ascending:false}).limit(24),
    ]);
    listings=(items.data??[]) as unknown as Listing[];
    rooms=live.data??[];
    error=!!(items.error||live.error);
  }
  return <div className="space-y-9">
    <section className="rounded-3xl border border-zinc-800 bg-gradient-to-br from-red-950 via-zinc-900 to-zinc-950 p-8 md:p-14">
      <h1>Buy, sell, and bid on sneakers</h1>
      <p className="mt-4 max-w-lg text-lg text-zinc-300">Shop fixed-price pairs or watch sellers show their sneakers live before you bid.</p>
      <Link href="/#sneaker-feed" className="button primary mt-6">Shop sneakers</Link>
    </section>
    {!enabled&&<p className="panel muted">The marketplace is awaiting its Supabase connection.</p>}
    {error&&<p role="alert">Some marketplace data is temporarily unavailable.</p>}
    <Feed initial={listings} initialRooms={rooms} userId={user?.id??null} enabled={enabled}/>
    <Suspense fallback={null}><DropNews/></Suspense>
  </div>;
}
