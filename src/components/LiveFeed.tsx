'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {liveDirectoryPageSize,liveFeedPageSize,marketplaceLivePreviewSize,loadLiveFeed,loadLiveFeedRoom,reloadLiveFeedRooms,type LiveFeedCursor,type LiveFeedPage,type LiveFeedRoom} from '@/lib/live-feed';
import {dollars,listingSize} from '@/lib/market';
import AdminRemoveListing from './AdminListingModeration';
import LiveSwipeFeed from './LiveSwipeFeed';

function LiveRoomCard({room,spotlight}:{room:LiveFeedRoom;spotlight:boolean}){
  const sneaker=room.pinned;
  return <Link href={'/live/'+room.id} prefetch={false} className={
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

function LiveHostCard({room}:{room:LiveFeedRoom}){
  return <Link href={'/live/'+room.id} prefetch={false} className="flex h-full min-w-0 flex-col gap-2 rounded-xl border border-[#006BB6]/60 bg-zinc-950 p-3 hover:border-[#F58426]">
    <div className="flex items-center gap-2">
      {room.host&&<span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-[#006BB6] text-xs font-black">{room.host.username.slice(0,1).toUpperCase()}</span>}
      <span className="rounded border border-[#F58426]/50 px-1.5 py-0.5 text-xs font-bold text-[#F58426]">● Live</span>
    </div>
    <h3 className="wrap-break-word text-sm font-bold leading-snug">{room.title}</h3>
    {room.host&&<p className="muted wrap-break-word text-xs">@{room.host.username}</p>}
  </Link>;
}

// PostgREST renders these timestamps in UTC; retain their fractional precision.
function newestFirst(a:LiveFeedCursor,b:LiveFeedCursor){
  if(a.created_at!==b.created_at) return a.created_at>b.created_at?-1:1;
  return a.id===b.id?0:a.id>b.id?-1:1;
}

function mergeRooms(current:LiveFeedRoom[],incoming:LiveFeedRoom[],ended:Set<string>){
  const next=new Map(current.map(room=>[room.id,room]));
  for(const room of incoming) next.set(room.id,room);
  return [...next.values()].filter(room=>!ended.has(room.id)).sort(newestFirst);
}

function LoadMore({load,busy,failed}:{load:()=>void;busy:boolean;failed:boolean}){
  const marker=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!marker.current||busy||failed) return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)) load();
    });
    observer.observe(marker.current);
    return ()=>observer.disconnect();
  },[load,busy,failed]);
  return <button ref={marker} type="button" onClick={load} disabled={busy} className="my-2">
    {busy?'Loading live sellers…':failed?'Retry loading live sellers':'Load more live sellers'}
  </button>;
}

type LivePresentation='default'|'hosts-row'|'hosts-directory';
export default function LiveFeed({initial,enabled,spotlight=false,presentation='default',directoryHref='/live-rooms',initialFailed=false}:{
  initial:LiveFeedPage;enabled:boolean;spotlight?:boolean;presentation?:LivePresentation;directoryHref?:string;initialFailed?:boolean;
}){
  const projection=presentation==='default'?'room':'host';
  const pageSize=presentation==='hosts-row'?marketplaceLivePreviewSize:presentation==='hosts-directory'?liveDirectoryPageSize:liveFeedPageSize;
  const [rooms,setRooms]=useState(initial.rooms);
  const [hasMore,setHasMore]=useState(Boolean(initial.next));
  const [loading,setLoading]=useState(false);
  const [loadError,setLoadError]=useState(false);
  const [refreshError,setRefreshError]=useState(initialFailed);
  const loadedRooms=useRef(initial.rooms);
  const requestMore=useRef<()=>void>(()=>{});
  const loadMore=useCallback(()=>requestMore.current(),[]);
  useEffect(()=>{loadedRooms.current=rooms;},[rooms]);

  useEffect(()=>{
    if(!enabled) return;
    const client=browserDb();
    const controller=new AbortController();
    const ended=new Set<string>();
    let cursor=initial.next;
    let expanded=false;
    let refreshing=false;
    let paging=false;
    let checkingOlder=false;
    let olderOffset=0;
    let scheduled:ReturnType<typeof setTimeout>|undefined;

    async function refresh(){
      if(refreshing||controller.signal.aborted) return;
      refreshing=true;
      try{
        const page=await loadLiveFeed(client,null,controller.signal,pageSize,projection);
        if(controller.signal.aborted) return;
        if(!expanded||!page.next){
          cursor=page.next;
          setHasMore(Boolean(cursor));
        }
        if(presentation!=='default') setRefreshError(false);
        const boundary=page.next;
        setRooms(current=>{
          const older=expanded&&boundary?current.filter(room=>newestFirst(room,boundary)>0):[];
          return mergeRooms(older,page.rooms,ended);
        });
      }catch(error){
        if(!controller.signal.aborted){
          if(presentation!=='default') setRefreshError(true);
          console.error('Could not refresh live rooms',error);
        }
      }finally{
        refreshing=false;
      }
    }

    async function refreshOlderRooms(){
      if(checkingOlder||!expanded||controller.signal.aborted) return;
      const older=loadedRooms.current.slice(pageSize);
      if(!older.length) return;
      if(olderOffset>=older.length) olderOffset=0;
      const ids=older.slice(olderOffset,olderOffset+pageSize).map(room=>room.id);
      checkingOlder=true;
      try{
        const live=await reloadLiveFeedRooms(client,ids,controller.signal,projection);
        if(controller.signal.aborted) return;
        const active=new Set(live.map(room=>room.id));
        for(const id of ids) if(!active.has(id)) ended.add(id);
        olderOffset+=active.size;
        setRooms(current=>mergeRooms(current,live,ended));
      }catch(error){
        if(!controller.signal.aborted) console.error('Could not refresh loaded live rooms',error);
      }finally{
        checkingOlder=false;
      }
    }

    requestMore.current=async()=>{
      if(paging||!cursor||controller.signal.aborted) return;
      const after=cursor;
      paging=true;
      expanded=true;
      setLoading(true);
      setLoadError(false);
      try{
        const page=await loadLiveFeed(client,after,controller.signal,pageSize,projection);
        if(controller.signal.aborted||cursor!==after) return;
        cursor=page.next;
        setHasMore(Boolean(cursor));
        setRooms(current=>mergeRooms(current,page.rooms,ended));
      }catch{
        if(!controller.signal.aborted) setLoadError(true);
      }finally{
        paging=false;
        if(!controller.signal.aborted) setLoading(false);
      }
    };

    function scheduleRefresh(){
      if(scheduled) return;
      scheduled=setTimeout(()=>{
        scheduled=undefined;
        void refresh();
      },400);
    }

    const channel=client.channel(spotlight?'live-spotlight':presentation==='hosts-row'?'marketplace-live-hosts':'live-directory')
      .on('postgres_changes',{event:'*',schema:'public',table:'live_streams'},event=>{
        const change=event.eventType==='DELETE'?event.old:event.new;
        const id=typeof change.id==='string'?change.id:null;
        if(id&&(event.eventType==='DELETE'||change.status==='ended')){
          ended.add(id);
          setRooms(current=>current.filter(room=>room.id!==id));
        }else if(id&&change.status==='live'){
          // A host may start a room that was prepared before the newest page.
          void loadLiveFeedRoom(client,id,controller.signal,projection).then(room=>{
            if(room&&!controller.signal.aborted) setRooms(current=>
              !cursor||newestFirst(room,cursor)<=0?mergeRooms(current,[room],ended):current);
          }).catch(()=>scheduleRefresh());
        }
        scheduleRefresh();
      });
    if(projection==='room'){
      channel.on('postgres_changes',{event:'UPDATE',schema:'public',table:'sneaker_listings',filter:'listing_type=eq.live_auction'},scheduleRefresh);
    }
    channel.subscribe(status=>{if(status==='SUBSCRIBED') void refresh();});
    const poll=setInterval(()=>{
      void refresh();
      void refreshOlderRooms();
    },15000);
    return ()=>{
      controller.abort();
      requestMore.current=()=>{};
      clearTimeout(scheduled);
      clearInterval(poll);
      void client.removeChannel(channel);
    };
  },[enabled,initial.next,pageSize,presentation,projection,spotlight]);

  if(presentation!=='default'){
    const row=presentation==='hosts-row';
    return <section aria-label="Live hosts" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>{row?'Live Hosts':'Live Now'}</h2>
        {row&&<Link href={directoryHref} className="button min-h-11">See More Live <span className="ml-1" aria-hidden="true">→</span></Link>}
      </div>
      {refreshError&&<p role="status">Live rooms could not refresh. Reconnecting…</p>}
      {!rooms.length?(!refreshError&&<p className="panel muted">No live rooms right now.</p>):
        <ul aria-label="Active live hosts" tabIndex={row?0:undefined} className={row
          ?'grid auto-cols-[minmax(9.5rem,1fr)] grid-flow-col gap-3 overflow-x-auto px-1 pb-2 pt-1'
          :'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4'}>
          {(row?rooms.slice(0,pageSize):rooms).map(room=><li key={room.id} className="min-w-0"><LiveHostCard room={room}/></li>)}
        </ul>}
      {!row&&hasMore&&<button type="button" disabled={loading} onClick={loadMore} className="min-h-11">
        {loading?'Loading live hosts…':loadError?'Retry loading live hosts':'See More Live'}
      </button>}
    </section>;
  }

  const more=()=>hasMore?<LoadMore load={loadMore} busy={loading} failed={loadError}/>:null;
  return <section id={spotlight?'live-rooms':undefined} className={spotlight?'space-y-4':'mx-auto max-w-3xl space-y-5'}>
    {spotlight?<div className="flex flex-wrap items-center justify-between gap-3">
      <h2>Live Now</h2>
      <nav className="flex flex-wrap gap-2" aria-label="Live and auction links">
        <Link className="button primary min-h-11" href="/live-rooms">View All Live Sellers →</Link>
        <Link className="button min-h-11" href="/auctions">Browse Auctions</Link>
      </nav>
    </div>:<h1>Live Rooms</h1>}
    {rooms.length===0&&!hasMore?<p className="panel muted">No live rooms right now.</p>:<>
      {spotlight&&rooms.length>1&&<a href="#after-live-feed" className="underline md:hidden">Skip live previews</a>}
      <LiveSwipeFeed rooms={rooms} more={more()} horizontal={spotlight}/>
      <div aria-label="Live seller rooms" className={spotlight?'hidden overflow-x-auto pb-2 md:block':'hidden md:block'} tabIndex={spotlight?0:undefined}>
        <ul className={spotlight?'grid grid-flow-col auto-cols-[minmax(14rem,1fr)] gap-3':'grid gap-5'}>
          {rooms.map(room=><li key={room.id} className="min-w-0"><LiveRoomCard room={room} spotlight={spotlight}/>{room.pinned&&<AdminRemoveListing listingId={room.pinned.id} compact/>}</li>)}
        </ul>
        {more()}
      </div>
    </>}
    {spotlight&&<><p id="upcoming-shows" className="muted scroll-mt-28 text-xs">Scheduled live shows aren’t listed yet. <Link href="/auctions" className="underline">See timed auctions.</Link></p><span id="after-live-feed"/></>}
  </section>;
}
