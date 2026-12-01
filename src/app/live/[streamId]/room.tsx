'use client';
import {useEffect,useState,type FormEvent} from 'react';
import Link from 'next/link';
import ListingCard,{useClock} from '@/components/ListingCard';
import {Player} from '@/components/Video';
import {browserDb} from '@/lib/browser';
import {dollars,listingFields,type Listing,type Room} from '@/lib/market';

type Message={id:number;body:string;author:{username:string}|null};
type Bid={id:number;amount_cents:number;bidder:{username:string}|null};

export default function LiveRoom({initial,userId}:{initial:Room;userId:string|null}){
  const [room,setRoom]=useState(initial);
  const [item,setItem]=useState<Listing|null>(null);
  const [messages,setMessages]=useState<Message[]>([]);
  const [bids,setBids]=useState<Bid[]>([]);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const now=useClock();
  useEffect(()=>{
    const client=browserDb();
    const id=initial.id;
    let disposed=false, revision=0;
    async function refresh(){
      const version=++revision;
      const [roomResult,chat]=await Promise.all([
        client.from('live_streams').select('*').eq('id',id).single(),
        client.from('live_chat').select('id,body,author:marketplace_profiles(username)').eq('stream_id',id).order('id',{ascending:false}).limit(50),
      ]);
      if(disposed||version!==revision||!roomResult.data) return;
      setRoom(roomResult.data);
      if(chat.data) setMessages((chat.data as unknown as Message[]).reverse());
      const pinned=roomResult.data.pinned_listing_id;
      if(!pinned){setItem(null);setBids([]);return;}
      const [listing,bidLog]=await Promise.all([
        client.from('sneaker_listings').select(listingFields).eq('id',pinned).maybeSingle(),
        client.from('bids').select('id,amount_cents,bidder:marketplace_profiles(username)').eq('listing_id',pinned).order('id',{ascending:false}).limit(10),
      ]);
      if(disposed||version!==revision) return;
      if(!listing.error) setItem(listing.data as unknown as Listing|null);
      if(bidLog.data) setBids(bidLog.data as unknown as Bid[]);
    }
    const channel=client.channel('room-'+id)
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'live_streams',filter:'id=eq.'+id},refresh)
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'live_chat',filter:'stream_id=eq.'+id},refresh)
      .on('postgres_changes',{event:'UPDATE',schema:'public',table:'sneaker_listings'},refresh)
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'bids'},refresh)
      .subscribe(status=>{if(status==='SUBSCRIBED')void refresh();});
    void refresh();
    const poll=setInterval(refresh,10000);
    return ()=>{disposed=true;clearInterval(poll);void client.removeChannel(channel);};
  },[initial.id]);
  async function chat(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    const body=String(new FormData(form).get('body')).trim();
    if(!userId||!body||room.status!=='live')return;
    setBusy(true);
    try{
      const {error}=await browserDb().from('live_chat').insert({stream_id:room.id,author_id:userId,body});
      if(error)throw error;
      form.reset();
      setNote('');
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  return <section className="space-y-5"><h1>{room.title}</h1><span className={room.status==='live'?'text-red-400 font-bold':'text-zinc-400 font-bold'}>{room.status==='live'?'● LIVE':room.status==='ended'?'ENDED':'PREPARING'}</span>
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="relative min-w-0 overflow-hidden rounded-2xl bg-zinc-900">
        {room.status==='live'?<div className="min-h-64"><Player roomId={room.id}/></div>:<p className="panel">{room.status==='ended'?'This broadcast has ended.':'The seller is preparing this broadcast.'}</p>}
        {item&&<div className="p-3 md:absolute md:inset-x-3 md:bottom-3"><ListingCard key={item.id} item={item} userId={userId} now={now} compact/></div>}
      </div>
      <aside className="panel min-w-0 space-y-3">
        <h2>Live Chat</h2>
        <ul className="max-h-64 space-y-2 overflow-auto break-words" aria-live="polite">{messages.map(m=><li key={m.id}><b className="text-emerald-400">@{m.author?.username||'member'}</b> {m.body}</li>)}</ul>
        {room.status==='live'&&(userId?<form onSubmit={chat} className="flex gap-2"><input aria-label="Chat message" maxLength={300} name="body" required/><button disabled={busy}>Send</button></form>:<Link href="/login" className="underline">Log in to chat</Link>)}
        {room.status==='ended'&&<p role="status">Chat is closed. This stream has ended.</p>}
        {note&&<p role="status">{note}</p>}
        <h2>Bid activity</h2>
        <ul className="space-y-1" aria-live="polite">{bids.map(bid=><li key={bid.id}>@{bid.bidder?.username||'bidder'} · {dollars(bid.amount_cents)}</li>)}</ul>
        {bids.length===0&&<p className="muted">No bids yet.</p>}
      </aside>
    </div>
  </section>;
}
