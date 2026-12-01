'use client';
import {useEffect,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {StreamCall,ParticipantView,useCallStateHooks,type Call,type StreamVideoClient} from '@stream-io/video-react-sdk';
import {Video} from '@/components/Video';
import {send,type Room} from '@/lib/market';

type Inventory={id:string;brand:string;model_name:string;listing_type:string};

function Preview(){
  const {useLocalParticipant}=useCallStateHooks();
  const local=useLocalParticipant();
  return local?<ParticipantView participant={local} className="aspect-video"/>:<p className="muted">Camera preview is off.</p>;
}

function Broadcast({client,room,inventory,onStatus}:{client:StreamVideoClient;room:Room;inventory:Inventory[];onStatus:(status:string)=>void}){
  const [call,setCall]=useState<Call|null>(null);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [used,setUsed]=useState<string[]>([]);
  const [selection,setSelection]=useState('');
  const [duration,setDuration]=useState(30);
  useEffect(()=>()=>{if(call)void call.leave().catch(console.error);},[call]);
  useEffect(()=>{
    if(room.status!=='live') return;
    const endOnExit=(event:PageTransitionEvent)=>{
      if(event.persisted) return;
      void fetch('/api/rooms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'end',roomId:room.id}),keepalive:true}).catch(()=>{});
    };
    window.addEventListener('pagehide',endOnExit);
    return ()=>window.removeEventListener('pagehide',endOnExit);
  },[room.id,room.status]);
  const listing=inventory.find(item=>item.id===selection);
  async function act(action:'camera'|'start'|'end'|'pin'){
    setBusy(true);
    setNote('');
    try{
      if(action==='camera'){
        const next=client.call('livestream',room.id);
        try{
          await next.join();
          await next.camera.enable();
          await next.microphone.enable();
          setCall(next);
        }catch(error){await next.leave().catch(()=>{});throw error;}
      }else{
        await send('rooms',{action,roomId:room.id,...(action==='pin'?{listingId:selection,seconds:duration}:{})});
        if(action==='start') onStatus('live');
        if(action==='end'){setCall(null);onStatus('ended');}
        if(action==='pin'){
          if(listing?.listing_type==='live_auction') setUsed([...used,selection]);
          setSelection('');
          setNote('Sneaker pinned to the live room.');
        }
      }
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  return <div className="panel space-y-4">
    {call&&<StreamCall call={call}><Preview/></StreamCall>}
    <div className="flex flex-wrap gap-2">
      {!call&&<button onClick={()=>act('camera')} disabled={busy}>Enable camera and microphone</button>}
      {room.status!=='live'&&<button disabled={!call||busy||inventory.length===0} className="primary" onClick={()=>act('start')}>Start Broadcast</button>}
      <button disabled={busy} onClick={()=>act('end')}>End Stream</button>
      {room.status==='live'&&<Link className="button" href={'/live/'+room.id} target="_blank">Open viewer room</Link>}
    </div>
    {inventory.length===0&&room.status!=='live'&&<p role="status">Post a sneaker with at least one photo before going live.</p>}
    {room.status==='live'&&<div className="grid gap-3">
      <label>Sneaker to pin<select value={selection} onChange={e=>setSelection(e.target.value)}><option value="">Select inventory</option>
        {inventory.filter(item=>!used.includes(item.id)).map(item=><option key={item.id} value={item.id}>{item.brand} {item.model_name}</option>)}
      </select></label>
      {listing?.listing_type==='live_auction'&&<label>Auction duration<select value={duration} onChange={e=>setDuration(Number(e.target.value))}>
        {[15,30,60].map(seconds=><option key={seconds} value={seconds}>{seconds} seconds</option>)}
      </select></label>}
      <button disabled={busy||!selection} onClick={()=>act('pin')}>{listing?.listing_type==='live_auction'?'Pin and start auction':'Pin sneaker'}</button>
    </div>}
    <p role="status">{note}</p>
  </div>;
}

export default function Studio({inventory,initial}:{inventory:Inventory[];initial:Room|null}){
  const [room,setRoom]=useState(initial);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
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
        <li><strong>Post a sneaker.</strong> Choose Fixed price or Queue for live and add at least one photo.</li>
        <li><strong>Prepare your room.</strong> Enter a title, then enable your camera and microphone and check the preview.</li>
        <li><strong>Start your broadcast.</strong> Select Start Broadcast, then pin a sneaker so viewers can buy or bid.</li>
      </ol>
      <Link href="/sell/post" className={inventory.length===0?'button primary':'button'}>
        {inventory.length===0?'Post Your First Sneaker':'Post Sneakers'}
      </Link>
    </section>
    {room?<><h2>{room.title}</h2><Video>{client=><Broadcast client={client} room={room} inventory={inventory} onStatus={status=>{
      if(status==='ended')window.location.reload();
      else setRoom({...room,status});
    }}/>}</Video></>:<form onSubmit={prepare} className="panel grid gap-4">
      <label>Room title<input name="title" maxLength={100} required/></label><button className="primary" disabled={busy}>Prepare room</button><p role="status">{note}</p>
    </form>}
  </section>;
}
