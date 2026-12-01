'use client';

import {useEffect,useState} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {loadLiveFeed,type LiveFeedRoom} from '@/lib/live-feed';
import {dollars,listingSize} from '@/lib/market';

function LiveRoomCard({room,spotlight}:{room:LiveFeedRoom;spotlight:boolean}){
  const sneaker=room.pinned;
  return <Link href={'/live/'+room.id} className={
    'group grid min-w-0 grid-rows-[1fr_auto] gap-3 rounded-2xl border border-zinc-800 bg-zinc-900 p-3 transition hover:border-emerald-400 sm:p-4 '+
    (spotlight?'h-full':'min-h-72 bg-linear-to-br from-zinc-900 to-zinc-950 sm:min-h-96')
  }>
    <div className={'flex min-w-0 flex-col justify-between gap-3 '+(spotlight?'min-h-24':'min-h-40')}>
      <span className="w-fit rounded-md bg-red-600 px-2 py-1 text-xs font-bold text-white">● LIVE</span>
      <div className="flex min-w-0 items-center gap-3">
        {room.host&&<span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-950 font-bold text-emerald-300">
          {room.host.username.slice(0,1).toUpperCase()}
        </span>}
        <div className="min-w-0">
          <h3 className={'wrap-break-word font-bold '+(spotlight?'text-base':'text-xl sm:text-2xl')}>{room.title}</h3>
          {room.host&&<p className="muted wrap-break-word text-sm">@{room.host.username}</p>}
        </div>
      </div>
    </div>
    {sneaker&&<div className="flex min-w-0 items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-2">
      {sneaker.photo_urls[0]&&<Image unoptimized width={72} height={72} src={sneaker.photo_urls[0]}
        alt={sneaker.brand+' '+sneaker.model_name} className="size-14 shrink-0 rounded-lg object-cover sm:size-16" loading="lazy"/>}
      <div className="min-w-0">
        <p className="muted text-sm">{listingSize(sneaker)}</p>
        <p className="wrap-break-word font-bold tabular-nums">{dollars(sneaker.high_bid_cents??sneaker.price_cents)}</p>
      </div>
    </div>}
  </Link>;
}

export default function LiveFeed({initial,enabled,spotlight=false}:{initial:LiveFeedRoom[];enabled:boolean;spotlight?:boolean}){
  const [rooms,setRooms]=useState(initial);
  useEffect(()=>{
    if(!enabled) return;
    const client=browserDb();
    let request:AbortController|undefined;
    let scheduled:ReturnType<typeof setTimeout>|undefined;
    let active=true;
    let refreshPending=false;

    async function refresh(){
      if(request){refreshPending=true;return;}
      const controller=new AbortController();
      request=controller;
      try{
        const next=await loadLiveFeed(client,spotlight,controller.signal);
        if(active) setRooms(next);
      }catch(error){
        if(active) console.error('Could not refresh live rooms',error);
      }finally{
        request=undefined;
        if(active&&refreshPending){refreshPending=false;scheduleRefresh();}
      }
    }

    function scheduleRefresh(){
      if(scheduled) return;
      scheduled=setTimeout(()=>{
        scheduled=undefined;
        void refresh();
      },400);
    }

    const channel=client.channel(spotlight?'live-spotlight':'live-directory')
      .on('postgres_changes',{event:'*',schema:'public',table:'live_streams'},scheduleRefresh)
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'sneaker_listings',filter:'listing_type=eq.live_auction'},scheduleRefresh)
      .subscribe(status=>{if(status==='SUBSCRIBED') void refresh();});
    const poll=setInterval(()=>void refresh(),10000);
    return ()=>{active=false;request?.abort();clearTimeout(scheduled);clearInterval(poll);void client.removeChannel(channel);};
  },[enabled,spotlight]);

  return <section id={spotlight?'live-rooms':undefined} className={spotlight?'space-y-4':'mx-auto max-w-lg space-y-5'}>
    {spotlight?<div className="flex flex-wrap items-center justify-between gap-3">
      <h2>Live Now</h2>
      <Link className="button primary" href="/live-rooms">View All Live Sellers →</Link>
    </div>:<h1>Live Rooms</h1>}
    {rooms.length===0?<p className="panel muted">No live rooms right now.</p>:
      <ul className={spotlight?'grid gap-3 sm:grid-cols-2 lg:grid-cols-4':'grid gap-5'}>
        {rooms.map(room=><li key={room.id} className="min-w-0"><LiveRoomCard room={room} spotlight={spotlight}/></li>)}
      </ul>}
  </section>;
}
