'use client';

import {useCallback,useState} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import useRealtimeRefresh from '@/components/useRealtimeRefresh';

const Player=dynamic(()=>import('@/components/Video').then(video=>video.Player),{
  ssr:false,loading:()=><p role="status">Connecting video…</p>,
});

type LiveRoom=Awaited<ReturnType<typeof loadSellerLiveRoom>>;

export default function StorefrontLive({sellerId,initial,banner=false,left=false}:{sellerId:string;initial:LiveRoom;banner?:boolean;left?:boolean}){
  const load=useCallback((signal:AbortSignal)=>loadSellerLiveRoom(browserDb(),sellerId,signal),[sellerId]);
  const {value:room}=useRealtimeRefresh(initial,true,load,'live_streams','seller_id=eq.'+sellerId);
  if(!room) return null;
  return <aside aria-label="Seller livestream" className={banner
    ?'panel min-w-0 w-full space-y-3'
    :`panel min-w-0 space-y-3 md:w-2/5 md:max-w-[22rem] md:shrink-0${left?' md:order-first':''}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>Live broadcast</h2>
      <span className="font-semibold text-red-400">● LIVE</span>
    </div>
    <Broadcast key={room.id} room={room} banner={banner}/>
  </aside>;
}

function Broadcast({room,banner}:{room:NonNullable<LiveRoom>;banner:boolean}){
  const [muted,setMuted]=useState(true);
  return <>
    <p className="wrap-break-word font-semibold">{room.title}</p>
    <div className={'str-video mx-auto aspect-video w-full overflow-hidden rounded-xl bg-black'+(banner?' max-w-2xl':'')}>
      <Player roomId={room.id} spectator muted={muted}/>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={()=>setMuted(value=>!value)}>{muted?'Turn on sound':'Mute sound'}</button>
      <Link className="underline" href={'/live/'+room.id}>Open Live Room</Link>
    </div>
  </>;
}
