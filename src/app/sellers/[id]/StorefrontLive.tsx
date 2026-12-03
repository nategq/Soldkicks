'use client';

import {useCallback,useState} from 'react';
import dynamic from 'next/dynamic';
import {browserDb} from '@/lib/browser';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import useRealtimeRefresh from '@/components/useRealtimeRefresh';

const Player=dynamic(()=>import('@/components/Video').then(video=>video.Player),{
  ssr:false,loading:()=><p role="status">Connecting video…</p>,
});

type LiveRoom=Awaited<ReturnType<typeof loadSellerLiveRoom>>;

export default function StorefrontLive({sellerId,initial}:{sellerId:string;initial:LiveRoom}){
  const load=useCallback((signal:AbortSignal)=>loadSellerLiveRoom(browserDb(),sellerId,signal),[sellerId]);
  const {value:room,failed}=useRealtimeRefresh(initial,true,load,'live_streams','seller_id=eq.'+sellerId);
  return <aside aria-label="Seller livestream" className="panel min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>Live broadcast</h2>
      <span aria-live="polite" className={room?'font-semibold text-red-400':'muted text-sm'}>
        {room?'● LIVE':failed?'Status unavailable':'Offline'}
      </span>
    </div>
    {room?<Broadcast key={room.id} room={room}/>:<div className="grid aspect-video place-items-center rounded-xl bg-zinc-900 p-4 text-center muted">
      The broadcast plays here when the seller goes live.
    </div>}
  </aside>;
}

function Broadcast({room}:{room:NonNullable<LiveRoom>}){
  const [muted,setMuted]=useState(true);
  return <>
    <p className="wrap-break-word font-semibold">{room.title}</p>
    <div className="str-video aspect-video overflow-hidden rounded-xl bg-black">
      <Player roomId={room.id} spectator muted={muted}/>
    </div>
    <button type="button" onClick={()=>setMuted(value=>!value)}>{muted?'Turn on sound':'Mute sound'}</button>
  </>;
}
