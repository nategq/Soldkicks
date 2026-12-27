'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import ListingCard,{useClock} from '@/components/ListingCard';
import LiveAuctionPill from '@/components/LiveAuctionPill';
import DirectAuctionPanel from '@/components/DirectAuctionPanel';
import LiveChat from '@/components/LiveChat';
import {LiveRoomMerchViewer} from '@/components/LiveRoomMerch';
import {useBroadcast} from '@/components/BroadcastContext';
import {Player} from '@/components/Video';
import {browserDb} from '@/lib/browser';
import {dollars,listingFields,type Listing,type Room} from '@/lib/market';
import {storefrontHref} from '@/lib/storefront';
import AdminLiveRoomBar from './AdminLiveRoomBar';
import LiveRoomOfficialWarning from './LiveRoomOfficialWarning';
import MultiSellerAuctionPanel from './MultiSellerAuctionPanel';

type Bid={id:number;amount_cents:number;bidder:{username:string}|null};
type ModeratedRoom=Room&{moderation_ended_at?:string|null;moderation_stream_ended_at?:string|null};

export default function LiveRoom({initial,hostHandle,userId,ownsRoom,moderator=null,directAuctionPanel=false,livePilot=false,liveMultiSeller=false,verifiedAuctionUser=false,auctionReadAvailable=true,liveMerch=false,liveModerationEnabled=false}:{
  initial:ModeratedRoom;hostHandle:string|null;userId:string|null;ownsRoom:boolean;
  directAuctionPanel?:boolean;livePilot?:boolean;liveMultiSeller?:boolean;verifiedAuctionUser?:boolean;auctionReadAvailable?:boolean;liveMerch?:boolean;liveModerationEnabled?:boolean;
  moderator?:{adminId:string;hostId:string}|null;
}){
  const [room,setRoom]=useState(initial);
  const [item,setItem]=useState<Listing|null>(null);
  const [bids,setBids]=useState<Bid[]>([]);
  const closedHere=useRef(false);
  const now=useClock();
  const {session}=useBroadcast();
  useEffect(()=>{
    const client=browserDb();
    const id=initial.id;
    let disposed=false, revision=0;
    async function refresh(){
      const version=++revision;
      const roomResult=await client.from('live_streams').select('*').eq('id',id).single();
      if(disposed||version!==revision||!roomResult.data||(closedHere.current&&roomResult.data.status!=='ended')) return;
      const pinned=roomResult.data.pinned_listing_id;
      if(!pinned||roomResult.data.status!=='live'){setRoom(roomResult.data);setItem(null);setBids([]);return;}
      const listing=await client.from('sneaker_listings').select(listingFields).eq('id',pinned).maybeSingle();
      const bidQuery=client.from('bids').select('id,amount_cents,bidder:marketplace_profiles(username)')
        .eq('listing_id',pinned).order('id',{ascending:false}).limit(10);
      if(listing.data?.live_round_started_at) bidQuery.gte('created_at',listing.data.live_round_started_at);
      const bidLog=await bidQuery;
      if(disposed||version!==revision||closedHere.current) return;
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
  return <section className="space-y-4" aria-label="Live room" data-browse-page="live-room">
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h1 className="min-w-0 wrap-break-word">{room.title}</h1>
      <span role="status" className={'rounded-full px-2.5 py-1 text-xs font-bold '+(room.status==='live'?'bg-orange-950 text-orange-300':'bg-zinc-900 text-zinc-300')}>{room.status==='live'?'● LIVE':room.status==='ended'?'ENDED':'PREPARING'}</span>
      {(ownsRoom||session)&&<Link className="button ml-auto" href="/sell/studio">← Return to Studio</Link>}
      {hostHandle&&<p className="basis-full text-sm">
        <Link href={storefrontHref(hostHandle)} prefetch={false} className="inline-flex max-w-full flex-wrap items-center gap-x-1 rounded-md border border-sky-800 bg-zinc-950 px-3 py-2 font-semibold text-sky-200 hover:border-orange-400">
          Visit storefront <span className="min-w-0 wrap-break-word">@{hostHandle}</span>
        </Link>
      </p>}
    </header>
    {moderator&&<AdminLiveRoomBar roomId={room.id} adminId={moderator.adminId} hostId={moderator.hostId}
      hostHandle={hostHandle} live={room.status==='live'} pending={Boolean(room.moderation_ended_at&&!room.moderation_stream_ended_at)}
      onRoomClosed={()=>{
        closedHere.current=true;setRoom(current=>({...current,status:'ended',pinned_listing_id:null}));setItem(null);setBids([]);
      }}/>}
    {room.status==='live'&&<LiveRoomOfficialWarning key={room.id} roomId={room.id}/>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        {room.status==='live'?<div role="region" aria-label="Live broadcast" className="str-video relative aspect-video min-h-36 overflow-hidden rounded-2xl border border-sky-950 bg-black [&_video]:object-contain! [&_[class$=early-viewers-count]]:hidden! [&>p[role=alert]]:absolute [&>p[role=alert]]:inset-x-2 [&>p[role=alert]]:bottom-2 [&>p[role=alert]]:rounded-lg [&>p[role=alert]]:bg-black/90 [&>p[role=alert]]:p-2">
          <Player roomId={room.id} spectator/>
          {!directAuctionPanel&&item?.listing_type==='live_auction'&&item.status==='active'&&
            <LiveAuctionPill endsAt={item.ends_at} now={now} promo={room.auction_promo}/>}
        </div>:<p className="panel">{room.status==='ended'?'This broadcast has ended.':'The seller is preparing this broadcast.'}</p>}
        {!auctionReadAvailable&&<p role="status">Auction controls are temporarily unavailable. You can still watch and chat.</p>}
        {livePilot&&!userId&&room.status==='live'&&<Link className="button min-h-11" href="/login">Sign in to join the auction</Link>}
        {liveMultiSeller&&room.status==='live'&&!verifiedAuctionUser&&<p role="status">
          {userId?'Verify your SoldKicks email to join the auction.':<Link className="button min-h-11" href="/login">Sign in to join the auction</Link>}
        </p>}
        {liveMultiSeller&&verifiedAuctionUser&&auctionReadAvailable&&(room.status==='live'||room.status==='ended'&&!ownsRoom)&&
          <MultiSellerAuctionPanel key={room.id} roomId={room.id} role={ownsRoom?'seller':'buyer'} quietUnavailable={room.status==='ended'}/>}
        {directAuctionPanel&&!liveMultiSeller&&auctionReadAvailable&&(!livePilot||userId)&&room.status==='live'&&<DirectAuctionPanel key={room.id} roomId={room.id} role={ownsRoom?'host':'viewer'} livePilot={livePilot}/>}
        {liveMerch&&room.status==='live'&&<LiveRoomMerchViewer key={room.id} roomId={room.id}/>}
        {item&&<section aria-labelledby="live-item-title" className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3">
          <h2 id="live-item-title" className="mb-2 text-base text-sky-300">Current live item</h2>
          <ListingCard key={item.id} item={item} roomId={room.id} liveOffer={!directAuctionPanel&&room.status==='live'&&room.pinned_listing_id===item.id}
            userId={directAuctionPanel&&item.listing_type==='live_auction'?null:userId}
            now={directAuctionPanel&&item.listing_type==='live_auction'?null:now} compact hideLiveCountdown/>
          {!directAuctionPanel&&<details key={'bids-'+item.id} className="mt-2 px-1 text-sm">
            <summary className="w-fit cursor-pointer py-2 text-sky-300">Bid activity</summary>
            <ul className="max-h-40 space-y-1 overflow-auto" aria-live="polite">{bids.map(bid=><li key={bid.id}>@{bid.bidder?.username||'bidder'} · {dollars(bid.amount_cents)}</li>)}</ul>
            {bids.length===0&&<p className="muted">No bids yet.</p>}
          </details>}
        </section>}
      </div>
      <aside aria-label="Live chat" className="panel min-w-0">
        <LiveChat room={room} userId={userId} phase12ModerationEnabled={liveModerationEnabled}/>
      </aside>
    </div>
  </section>;
}
