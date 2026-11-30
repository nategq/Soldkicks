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
    <section className="market-hero">
      <h1>Find your <em>next pair.</em></h1>
      <p>Shop the feed, catch a seller live, or put your own pair up for auction.</p>
      <Link href="/#sneaker-feed" className="button primary">Shop sneakers <span aria-hidden="true" className="ml-3">↗</span></Link>
    </section>
    <section aria-label="Social media" className="mt-4 border-t border-zinc-800 pt-4"><h2 className="flex items-center gap-2 font-semibold">Follow <img src="/sold-kicks-mark.webp" width="108" height="54" alt="Sold Kicks" className="object-contain"/></h2><div className="mt-3 flex flex-wrap gap-3"><a href="https://www.instagram.com/soldkicks/" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on Instagram" title="Instagram" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm5 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm6-2a1.2 1.2 0 1 0 0 2.4A1.2 1.2 0 0 0 18 5z"/></svg></a><a href="https://www.tiktok.com/@soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on TikTok" title="TikTok" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M16 2h3c0 3 2 5 5 5v4c-3 0-5-1-6-2v7a7 7 0 1 1-7-7v4a3 3 0 1 0 3 3V2z"/></svg></a><a href="https://x.com/soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on X" title="X" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M3 2h5l5 7 6-7h3l-8 9 9 11h-6l-6-8-7 8H1l9-10L3 2zm3 2 12 16h2L8 4H6z"/></svg></a><a href="https://www.youtube.com/@soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on YouTube" title="YouTube" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M22 7a3 3 0 0 0-2-2C17 4 7 4 4 5a3 3 0 0 0-2 2c-.5 3-.5 7 0 10a3 3 0 0 0 2 2c3 1 13 1 16 0a3 3 0 0 0 2-2c.5-3 .5-7 0-10zM10 8l6 4-6 4z"/></svg></a><a href="https://www.facebook.com/soldkicks" target="_blank" rel="noopener noreferrer" aria-label="SoldKicks on Facebook" title="Facebook" className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-700 hover:border-white focus-visible:outline focus-visible:outline-2"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="currentColor" fillRule="evenodd"><path d="M14 22v-9h3l.5-4H14V7c0-1 .5-2 2-2h2V2h-3c-4 0-5 2-5 5v2H7v4h3v9z"/></svg></a></div><p className="mt-2 text-sm">@soldkicks</p></section>
    {!enabled&&<p className="panel muted">The marketplace is awaiting its Supabase connection.</p>}
    {error&&<p role="alert">Some marketplace data is temporarily unavailable.</p>}
    <Feed initial={listings} initialRooms={rooms} userId={user?.id??null} enabled={enabled}/>
    <Suspense fallback={null}><DropNews/></Suspense>
  </div>;
}
