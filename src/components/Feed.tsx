'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {listingFields,type Listing,type Room} from '@/lib/market';
import ListingCard,{useClock} from './ListingCard';

export default function Feed({initial,initialRooms,userId,enabled}:{initial:Listing[];initialRooms:Room[];userId:string|null;enabled:boolean}){
  const [listings,setListings]=useState(initial);
  const [rooms,setRooms]=useState(initialRooms);
  const [filter,setFilter]=useState('all');
  const [query,setQuery]=useState('');
  const now=useClock();
  useEffect(()=>{
    if(!enabled) return;
    const client=browserDb();
    let active=true;
    async function refresh(){
      const [items,live]=await Promise.all([
        client.from('sneaker_listings').select(listingFields).eq('status','active').order('created_at',{ascending:false}).limit(100),
        client.from('live_streams').select('*').eq('status','live').order('created_at',{ascending:false}).limit(24),
      ]);
      if(active&&items.data) setListings(items.data as unknown as Listing[]);
      if(active&&live.data) setRooms(live.data);
    }
    const channel=client.channel('market-feed')
      .on('postgres_changes',{event:'*',schema:'public',table:'sneaker_listings'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'live_streams'},refresh)
      .subscribe(status=>{if(status==='SUBSCRIBED') void refresh();});
    const poll=setInterval(refresh,15000);
    return ()=>{active=false;clearInterval(poll);void client.removeChannel(channel);};
  },[enabled]);
  const matching=listings.filter(item=>(filter==='all'||item.listing_type===filter)&&
    (item.ends_at===null || now===null || Date.parse(item.ends_at)>now || (userId!==null && userId===item.high_bidder_id))&&
    (item.brand+' '+item.model_name+' '+item.style_code_sku+' '+item.condition).toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <section id="live-rooms" className="space-y-4">
      <h2>Live Rooms</h2>
      {rooms.length===0?<p className="panel muted">No live rooms right now.</p>:<ul className="flex snap-x gap-3 overflow-x-auto pb-2">
        {rooms.map(room=><li key={room.id} className="panel min-w-56 snap-start"><Link href={'/live/'+room.id} className="block">
          <span className="text-sm font-bold text-red-400">● LIVE</span><h3 className="mt-2 text-lg font-bold">{room.title}</h3>
        </Link></li>)}
      </ul>}
    </section>
    <section id="sneaker-feed" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4"><h2>Sneaker Feed</h2>
        <label className="w-full sm:w-72">Search sneakers<input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Brand, model, or SKU"/></label>
      </div>
      <div className="flex flex-wrap gap-2">{[['all','All'],['buy_now','Buy Now'],['timed_auction','Timed Auctions']].map(([key,label])=>
        <button key={key} className={filter===key?'primary':''} aria-pressed={filter===key} onClick={()=>setFilter(key)}>{label}</button>)}</div>
      {matching.length===0?<p className="panel muted">No sneakers match this view.</p>:<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {matching.map(item=><ListingCard key={item.id} item={item} userId={userId} now={now}/>)}
      </div>}
    </section>
  </>;
}
