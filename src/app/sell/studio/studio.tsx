'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {StreamCall,ParticipantView,useCallStateHooks,type Call,type StreamVideoClient} from '@stream-io/video-react-sdk';
import {Video} from '@/components/Video';
import Image from 'next/image';
import {useClock} from '@/components/ListingCard';
import LiveChat from '@/components/LiveChat';
import {browserDb} from '@/lib/browser';
import {dollars,listingSize,send,type Room} from '@/lib/market';
import {canPin,loadInventory,type InventoryItem} from '@/lib/studio-inventory';

function Preview(){
  const {useLocalParticipant}=useCallStateHooks();
  const local=useLocalParticipant();
  return local?<ParticipantView participant={local} className="aspect-video"/>:<p className="muted">Camera preview is off.</p>;
}

function Broadcast({client,room,inventory,onStatus,onRefresh}:{client:StreamVideoClient;room:Room;inventory:InventoryItem[];onStatus:(status:string)=>void;onRefresh:()=>Promise<void>}){
  const [call,setCall]=useState<Call|null>(null);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const cameraRelease=useRef<(()=>void)|null>(null);
  const [selection,setSelection]=useState('');
  const [duration,setDuration]=useState('30');
  const now=useClock();
  useEffect(()=>{
    if(!call)return;
    const release=cameraRelease.current;
    return ()=>{void call.leave().catch(console.error).finally(()=>release?.());};
  },[call]);
  useEffect(()=>{
    if(!call||room.status!=='live') return;
    const endOnExit=(event:PageTransitionEvent)=>{
      if(event.persisted) return;
      void fetch('/api/rooms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'end',roomId:room.id}),keepalive:true}).catch(()=>{});
    };
    window.addEventListener('pagehide',endOnExit);
    return ()=>window.removeEventListener('pagehide',endOnExit);
  },[call,room.id,room.status]);
  const candidates=inventory.filter(item=>canPin(item)&&item.id!==room.pinned_listing_id);
  const listing=candidates.find(item=>item.id===selection);
  const canBroadcast=inventory.some(item=>canPin(item)&&item.photo_urls.length>0);

  async function enableCamera(){
    if(navigator.locks){
      await new Promise<void>((resolve,reject)=>{
        void navigator.locks.request('soldkicks-camera-'+room.id,{ifAvailable:true},lock=>{
          if(!lock){reject(new Error('The camera is already connected in another Seller Studio tab.'));return;}
          return new Promise<void>(release=>{
            cameraRelease.current=release;
            resolve();
          });
        }).catch(reject);
      });
    }
    const next=client.call('livestream',room.id);
    try{
      await next.join();
      await next.camera.enable();
      await next.microphone.enable();
      setCall(next);
    }catch(error){
      await next.leave().catch(()=>{});
      cameraRelease.current?.();
      throw error;
    }
  }
  const pinned=inventory.find(item=>item.id===room.pinned_listing_id&&item.listing_type==='live_auction');
  const remaining=pinned?.ends_at&&now!==null?Math.max(0,Math.ceil((Date.parse(pinned.ends_at)-now)/1000)):null;
  const flashOpen=pinned?.status==='active'&&remaining!==0;

  async function act(action:'camera'|'start'|'end'|'start_flash'|'end_flash',form?:FormData){
    setBusy(true);
    setNote('');
    try{
      if(action==='camera'){
        await enableCamera();
      }else{
        const result=await send('rooms',{action,roomId:room.id,
          ...(action==='start_flash'?{
            listingId:listing?.id,seconds:duration==='open'?null:Number(duration),
            priceCents:Math.round(Number(form?.get('price'))*100),
          }:{}),
          ...(action==='end_flash'?{listingId:pinned?.id}:{}),
        });
        if(action==='start') onStatus('live');
        if(action==='end'){setCall(null);onStatus('ended');}
        if(action==='start_flash'||action==='end_flash'){
          await onRefresh();
          setSelection('');
          setNote(action==='start_flash'?'Flash bid started.':result.winningBidCents===null
            ?'Flash bid ended without a winner.'
            :'Winning bid awarded at '+dollars(result.winningBidCents)+'. The winner can pay from their profile.');
        }
      }
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  return <div className="panel space-y-4">
    {call&&<StreamCall call={call}><Preview/></StreamCall>}
    <div className="flex flex-wrap gap-2">
      <Link className="button" href="/" target={call?'_blank':undefined} rel={call?'noopener noreferrer':undefined}>← Home{call?' (new tab)':''}</Link>
      <Link className="button" href="/sell" target={call?'_blank':undefined} rel={call?'noopener noreferrer':undefined}>Seller Dashboard</Link>
      {call&&<p className="w-full text-sm">Keep this Studio tab open while browsing. Return to this tab to manage your camera and broadcast. Mobile browsers may pause camera access in the background.</p>}
      {!call&&<button onClick={()=>act('camera')} disabled={busy}>Enable camera and microphone</button>}
      {room.status!=='live'&&<button disabled={!call||busy||!canBroadcast} className="primary" onClick={()=>act('start')}>Start Broadcast</button>}
      <button disabled={busy} onClick={()=>act('end')}>End Stream</button>
      {room.status==='live'&&<Link className="button" href={'/live/'+room.id+'?studio=1'} target="_blank" rel="noopener noreferrer">Open Viewer Room</Link>}
    </div>
    {!canBroadcast&&room.status!=='live'&&<p role="status">Queue a live-only sneaker with at least one photo before going live.</p>}
    {room.status==='live'&&<>
      {pinned&&<section className="space-y-2">
        <h3 className="font-bold">{pinned.brand} {pinned.model_name}</h3>
        <p>{pinned.status==='sold'?'Sold':flashOpen?(remaining===null?'Open · No Timer':remaining+' seconds remaining')
          :pinned.high_bid_cents!==null?'Winner awarded · Awaiting payment':'Flash bid ended'}
          {pinned.high_bid_cents!==null&&' · '+dollars(pinned.high_bid_cents)}</p>
        {flashOpen&&<button className="primary" disabled={busy} onClick={()=>act('end_flash')}>End Bid &amp; Award Winner Now</button>}
        {!flashOpen&&pinned.status==='active'&&pinned.high_bid_cents===null&&
          <button disabled={busy} onClick={()=>act('end_flash')}>Return sneaker to queue</button>}
      </section>}
      <form onSubmit={event=>{event.preventDefault();void act('start_flash',new FormData(event.currentTarget));}}>
        <fieldset disabled={busy||flashOpen} className="grid gap-3">
          <label>Live queue<select value={listing?.id??''} onChange={e=>setSelection(e.target.value)} required><option value="">Select a sneaker</option>
            {candidates.map(item=><option key={item.id} value={item.id}>{item.brand} {item.model_name}</option>)}
          </select></label>
          {listing&&<label>Starting price (USD)<input key={listing.id} name="price" type="number" min="5" max="10000" step=".01" required defaultValue={(listing.price_cents/100).toFixed(2)}/></label>}
          <label>Flash bid duration<select value={duration} onChange={e=>setDuration(e.target.value)}>
            {[15,30,60].map(seconds=><option key={seconds} value={seconds}>{seconds} seconds</option>)}
            <option value="open">Open / No Timer</option>
          </select></label>
          <button className="primary" disabled={!listing}>Pin &amp; Start Flash Bid</button>
        </fieldset>
      </form>
    </>}
    <p role="status">{note}</p>
  </div>;
}

export default function Studio({inventory:initialInventory,initial,sellerId}:{inventory:InventoryItem[];initial:Room|null;sellerId:string}){
  const [inventory,setInventory]=useState(initialInventory);
  const [room,setRoom]=useState(initial);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const hasInventory=inventory.some(item=>canPin(item)&&item.photo_urls.length>0);
  const roomId=room?.id;
  const refreshAfterAction=useRef<()=>Promise<void>>(async()=>{});
  useEffect(()=>{
    const client=browserDb();
    let active=true;
    let inventoryVersion=0;
    let roomVersion=0;
    async function refreshInventory(){
      const version=++inventoryVersion;
      try{
        const items=await loadInventory(client,sellerId,true);
        if(active&&version===inventoryVersion)setInventory(items);
      }catch(error){console.error(error);}
    }
    async function refreshRoom(){
      if(!roomId)return;
      const version=++roomVersion;
      const {data}=await client.from('live_streams').select('*').eq('id',roomId).maybeSingle();
      if(active&&version===roomVersion&&data)setRoom(data);
    }
    const refresh=async()=>{await Promise.all([refreshInventory(),refreshRoom()]);};
    refreshAfterAction.current=refresh;
    const channel=client.channel('studio-'+sellerId)
      .on('postgres_changes',{event:'*',schema:'public',table:'sneaker_listings',filter:'seller_id=eq.'+sellerId},refresh);
    if(roomId)channel.on('postgres_changes',{event:'UPDATE',schema:'public',table:'live_streams',filter:'id=eq.'+roomId},refreshRoom);
    channel.subscribe(status=>{if(status==='SUBSCRIBED')refresh();});
    const poll=setInterval(refresh,10000);
    return ()=>{active=false;clearInterval(poll);void client.removeChannel(channel);};
  },[roomId,sellerId]);

  async function prepare(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const title=new FormData(event.currentTarget).get('title');
    setBusy(true);
    try{setRoom(await send('rooms',{action:'prepare',title}));}
    catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  return <section className="mx-auto max-w-3xl space-y-4"><h1>Seller Studio</h1>
    <section className="panel space-y-4">
      <h2>How to go live</h2>
      <ol className="list-decimal space-y-2 pl-5">
        <li><strong>Post a sneaker.</strong> Choose Live Stream Only and add at least one photo.</li>
        <li><strong>Prepare your room.</strong> Enter a title, then enable your camera and microphone and check the preview.</li>
        <li><strong>Start your broadcast.</strong> Select Start Broadcast, then pin a queued sneaker and start a flash bid.</li>
      </ol>
      <Link href="/sell/post" className={!hasInventory?'button primary':'button'}>
        {!hasInventory?'Post Your First Sneaker':'Post Sneakers'}
      </Link>
    </section>
    {room&&room.status!=='ended'?<><h2>{room.title}</h2><Video>{client=><Broadcast client={client} room={room} inventory={inventory} onRefresh={()=>refreshAfterAction.current()} onStatus={status=>{
      if(status==='ended')window.location.reload();
      else setRoom(current=>current?{...current,status}:current);
    }}/>}</Video>{room.status==='live'&&<aside className="panel"><LiveChat room={room} userId={sellerId}/></aside>}</>:<form onSubmit={prepare} className="panel grid gap-4">
      <label>Room title<input name="title" maxLength={100} required/></label><button className="primary" disabled={busy}>Prepare room</button><p role="status">{note}</p>
    </form>}
    <section className="space-y-3">
      <h2>Live sneaker inventory</h2>
      {inventory.length===0&&<p className="panel muted">You haven’t queued any live-only sneakers yet.</p>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {inventory.map(item=>{
          const pinned=room?.status==='live'&&room.pinned_listing_id===item.id;
          return <li key={item.id} className={`panel min-w-0 space-y-2 ${pinned?'ring-2 ring-emerald-400':''}`}>
            <h3 className="break-words font-bold">{item.brand} {item.model_name}</h3>
            <div className="grid grid-cols-4 gap-1">
              {item.photo_urls.map((url,index)=><a key={url} href={url} target="_blank" rel="noopener noreferrer" className={index===0?'col-span-4':''}>
                <Image unoptimized width={320} height={320} src={url} alt={item.model_name+' photo '+(index+1)} loading="lazy" className="aspect-square w-full rounded-lg object-cover"/>
              </a>)}
            </div>
            <p className="muted">{item.main_color??'Color unspecified'} · {listingSize(item)}</p>
            <p>{item.status!=='queued'&&dollars(item.high_bid_cents??item.price_cents)+' · '}<span className="capitalize">{item.status.replaceAll('_',' ')}</span></p>
            {pinned&&<p className="font-bold text-emerald-400">Pinned live</p>}
          </li>;
        })}
      </ul>
    </section>
  </section>;
}
