'use client';

import {useEffect,useRef,useState,type ReactNode} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import Image from 'next/image';
import {dollars,listingSize} from '@/lib/market';
import AdminRemoveListing from './AdminListingModeration';
import type {LiveFeedRoom} from '@/lib/live-feed';

const Player=dynamic(()=>import('./Video').then(video=>video.Player),{ssr:false});

export default function LiveSwipeFeed({rooms,more,horizontal=false}:{rooms:LiveFeedRoom[];more:ReactNode;horizontal?:boolean}){
  const feed=useRef<HTMLOListElement>(null);
  const [active,setActive]=useState<string|null>(null);

  useEffect(()=>{
    const elements=Array.from(feed.current?.querySelectorAll<HTMLElement>('[data-live-room]')??[]);
    const phone=window.matchMedia('(max-width: 767px)');
    const visible=new Map<Element,number>();
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries) visible.set(entry.target,entry.intersectionRatio);
      update();
    },{threshold:[0,.3,.55,.7,.85,1]});

    function update(){
      if(!phone.matches||document.hidden){setActive(null);return;}
      const best=elements.reduce<HTMLElement|null>((current,element)=>{
        const ratio=visible.get(element)??0;
        return ratio>=.55&&ratio>(current?visible.get(current)??0:0)?element:current;
      },null);
      setActive(best?.dataset.liveRoom??null);
    }
    elements.forEach(element=>observer.observe(element));
    phone.addEventListener('change',update);
    document.addEventListener('visibilitychange',update);
    return ()=>{
      observer.disconnect();
      phone.removeEventListener('change',update);
      document.removeEventListener('visibilitychange',update);
    };
  },[rooms]);

  return <ol ref={feed} aria-label="Swipe through live sellers"
    className={'h-[min(58svh,32rem)] rounded-2xl md:hidden '+(horizontal?'flex snap-x snap-mandatory gap-2 overflow-x-auto':'snap-y snap-mandatory space-y-2 overflow-y-auto')} tabIndex={0}>
    {rooms.map(room=><li key={room.id} data-live-room={room.id}
      className={'relative h-full snap-start overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 '+(horizontal?'w-[min(86%,26rem)] shrink-0':'')}>
      <div className="str-video absolute inset-0">
        {active===room.id?<Player key={room.id} roomId={room.id} spectator muted/>:
          room.pinned?.photo_urls[0]&&<Image unoptimized fill loading="lazy" sizes="100vw" src={room.pinned.photo_urls[0]}
            alt={room.pinned.brand+' '+room.pinned.model_name} className="object-contain"/>}
      </div>
      <div className="pointer-events-none absolute inset-x-0 top-0 p-3">
        <span className="rounded bg-red-600 px-2 py-1 text-xs font-bold text-white">● LIVE</span>
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 space-y-1 bg-linear-to-t from-black via-black/80 to-transparent p-4 pt-8">
        <h3 className="wrap-break-word font-bold">{room.title}</h3>
        {room.host&&<p className="text-sm">@{room.host.username}</p>}
        {room.pinned&&<p className="text-sm">{room.pinned.brand} {room.pinned.model_name} · {listingSize(room.pinned)} · {dollars(room.pinned.high_bid_cents??room.pinned.price_cents)}</p>}
        <Link className="button pointer-events-auto" href={'/live/'+room.id} prefetch={false}>Join live room</Link>
        {room.pinned&&<AdminRemoveListing listingId={room.pinned.id} compact/>}
      </div>
    </li>)}
    {more&&<li className={horizontal?'w-full shrink-0 snap-end':'snap-end'}>{more}</li>}
  </ol>;
}
