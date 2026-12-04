'use client';

import {useCallback,useState} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import useRealtimeRefresh from '@/components/useRealtimeRefresh';
import styles from './StorefrontHome.module.css';

const Player=dynamic(()=>import('@/components/Video').then(video=>video.Player),{
  ssr:false,loading:()=><p role="status">Connecting video…</p>,
});

type LiveRoom=Awaited<ReturnType<typeof loadSellerLiveRoom>>;

export default function StorefrontLive({sellerId,initial,banner=false}:{sellerId:string;initial:LiveRoom;banner?:boolean}){
  const load=useCallback((signal:AbortSignal)=>loadSellerLiveRoom(browserDb(),sellerId,signal),[sellerId]);
  const {value:room}=useRealtimeRefresh(initial,true,load,'live_streams','seller_id=eq.'+sellerId);
  if(!room) return null;
  return <aside aria-label="Seller livestream" className={`panel space-y-2 border-[#006bb6]/60 bg-zinc-950 ${styles.live}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg">Live from the shop</h2>
      <span className="font-semibold text-red-400">● LIVE</span>
    </div>
    <Broadcast key={room.id} room={room} banner={banner}/>
  </aside>;
}

function Broadcast({room,banner}:{room:NonNullable<LiveRoom>;banner:boolean}){
  const [muted,setMuted]=useState(true);
  return <>
    <p className="truncate text-sm font-semibold">{room.title}</p>
    <div className={`str-video mx-auto overflow-hidden rounded-xl bg-black ${styles.video}${banner?' max-w-3xl':''}`}>
      <Player roomId={room.id} spectator muted={muted}/>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={()=>setMuted(value=>!value)}>{muted?'Turn on sound':'Mute sound'}</button>
      <Link className="underline" href={'/live/'+room.id}>Open Live Room</Link>
    </div>
  </>;
}
