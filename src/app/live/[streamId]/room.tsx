'use client';
import {useEffect,useState} from 'react';
import Link from 'next/link';
import ListingCard,{useClock} from '@/components/ListingCard';
import LiveAuctionPill from '@/components/LiveAuctionPill';
import LivePaymentRecovery from '@/components/LivePaymentRecovery';
import LiveChat from '@/components/LiveChat';
import {useBroadcast} from '@/components/BroadcastContext';
import {Player} from '@/components/Video';
import {browserDb} from '@/lib/browser';
import {dollars,listingFields,type Listing,type Room} from '@/lib/market';

type Bid={id:number;amount_cents:number;bidder:{username:string}|null};

export default function LiveRoom({initial,userId,ownsRoom}:{initial:Room;userId:string|null;ownsRoom:boolean}){
  const [room,setRoom]=useState(initial);
  const [item,setItem]=useState<Listing|null>(null);
  const [bids,setBids]=useState<Bid[]>([]);
  const now=useClock();
  const {session}=useBroadcast();
  useEffect(()=>{
    const client=browserDb();
    const id=initial.id;
    let disposed=false, revision=0;
    async function refresh(){
      const version=++revision;
      const roomResult=await client.from('live_streams').select('*').eq('id',id).single();
      if(disposed||version!==revision||!roomResult.data) return;
      const pinned=roomResult.data.pinned_listing_id;
      if(!pinned||roomResult.data.status!=='live'){setRoom(roomResult.data);setItem(null);setBids([]);return;}
      const listing=await client.from('sneaker_listings').select(listingFields).eq('id',pinned).maybeSingle();
      const bidQuery=client.from('bids').select('id,amount_cents,bidder:marketplace_profiles(username)')
        .eq('listing_id',pinned).order('id',{ascending:false}).limit(10);
      if(listing.data?.live_round_started_at) bidQuery.gte('created_at',listing.data.live_round_started_at);
      const bidLog=await bidQuery;
      if(disposed||version!==revision) return;
      setRoom(roomResult.data);
      setItem(listing.data as unknown as Listing|null);
      setBids((bidLog.data??[]) as unknown as Bid[]);
    }
    const channel=client.channel('room-'+id)
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'live_streams',filter:'id=eq.'+id},refresh)
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'sneaker_listings'},refresh)
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'bids'},refresh)
      .subscribe(status=>{if(status==='SUBSCRIBED')void refresh();});
    void refresh();
    const poll=setInterval(refresh,10000);
    return ()=>{disposed=true;clearInterval(poll);void client.removeChannel(channel);};
  },[initial.id]);
  return <section className="space-y-5"><h1>{room.title}</h1>
    {(ownsRoom||session)&&<Link className="button" href="/sell/studio">← Return to Studio</Link>}
    <span className={room.status==='live'?'text-red-400 font-bold':'text-zinc-400 font-bold'}>{room.status==='live'?'● LIVE':room.status==='ended'?'ENDED':'PREPARING'}</span>
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="relative min-w-0 overflow-hidden rounded-2xl bg-zinc-900">
        {room.status==='live'?<div className="relative min-h-64">
          <Player roomId={room.id} spectator={ownsRoom||Boolean(session)}/>
          {item?.listing_type==='live_auction'&&item.status==='active'&&
            <LiveAuctionPill endsAt={item.ends_at} now={now} promo={room.auction_promo}/>}
        </div>:<p className="panel">{room.status==='ended'?'This broadcast has ended.':'The seller is preparing this broadcast.'}</p>}
        {item&&<div className="p-3 md:absolute md:inset-x-3 md:bottom-3"><ListingCard key={item.id} item={item} roomId={room.id} liveOffer={room.status==='live'&&room.pinned_listing_id===item.id} userId={userId} now={now} compact hideLiveCountdown/></div>}
      </div>
      <aside className="panel min-w-0 space-y-3">
        {ownsRoom&&<LivePaymentRecovery roomId={room.id}/>}
        <LiveChat room={room} userId={userId}/>
        <h2>Bid activity</h2>
        <ul className="space-y-1" aria-live="polite">{bids.map(bid=><li key={bid.id}>@{bid.bidder?.username||'bidder'} · {dollars(bid.amount_cents)}</li>)}</ul>
        {bids.length===0&&<p className="muted">No bids yet.</p>}
      </aside>
    </div>
  </section>;
}
