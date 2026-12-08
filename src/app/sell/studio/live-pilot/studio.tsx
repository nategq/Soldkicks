'use client';
import Link from 'next/link';
import {useRef,useState,type FormEvent} from 'react';
import {BroadcastCamera,useBroadcast} from '@/components/BroadcastContext';
import DirectAuctionPanel from '@/components/DirectAuctionPanel';

type Room={id:string;title:string;status:string};
type Lot={id:string;label:string;cents:number};
const endpoint='/api/live/direct-auction';
async function send(path:string,body:Record<string,unknown>){
  const r=await fetch(path,{method:'POST',credentials:'same-origin',redirect:'error',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const payload=await r.json();
  if(!r.ok)throw Error('Action unavailable');
  return payload;
}

export default function PilotStudio({initialRoom,lots}:{initialRoom:Room|null;lots:Lot[]}){
  const [room,setRoom]=useState(initialRoom),[title,setTitle]=useState(initialRoom?.title??'');
  const [lot,setLot]=useState(lots[0]?.id??''),[opening,setOpening]=useState(lots[0]?(lots[0].cents/100).toFixed(2):'5.00');
  const [note,setNote]=useState(''),[busy,setBusy]=useState(false);
  const locked=useRef(false);
  const {session,connect,markLive,disconnect}=useBroadcast();
  async function action(run:()=>Promise<void>){
    if(locked.current)return;
    locked.current=true;setBusy(true);setNote('');
    try{await run();}catch{setNote('Could not confirm this action. Check the room status and try again.');}
    finally{locked.current=false;setBusy(false);}
  }
  function prepareRoom(e:FormEvent<HTMLFormElement>){
    e.preventDefault();void action(async()=>{
      const x=await send(endpoint+'/host-room',{title});
      if(typeof x.roomId!=='string'||!['preparing','live'].includes(x.state))throw Error();
      setRoom({id:x.roomId,title,status:x.state});
      setNote('Room prepared. Connect your camera before going live.');
    });
  }
  function prepareLot(e:FormEvent<HTMLFormElement>){
    e.preventDefault();void action(async()=>{
      if(!room||!lots.some(x=>x.id===lot)||!/^\d{1,5}(\.\d{1,2})?$/.test(opening))throw Error();
      const amount=Math.round(Number(opening)*100);
      if(amount<500||amount>1000000)throw Error();
      const x=await send(endpoint,{action:'prepare',roomId:room.id,listingId:lot,openingBidCents:amount});
      if(!['preparing','existing_preparation'].includes(x.state))throw Error();
      setNote('Auction prepared. Start the countdown when buyers are ready.');
    });
  }
  return <section className="space-y-4">
    <h1>Live Auction Studio</h1>
    <p>The separate pilot seller profile supplies the auction inventory and receives seller proceeds. Your primary profile hosts the show.</p>
    <Link className="button min-h-11" href="/sell/post?pilot=1">Queue a sneaker for the pilot merchant</Link>
    {!lots.length&&<p role="status">No pilot lot is queued. Add a real, in-hand sneaker separately. Official Drops and primary-profile inventory can’t be used here.</p>}
    <p>This is the production seller pilot. Going live makes the broadcast public. Only eligible, prepared buyers can bid.</p>
    {!room&&<form className="panel flex flex-wrap items-end gap-2" onSubmit={prepareRoom}>
      <label>Show title<input className="block w-full" value={title} maxLength={100} required onChange={e=>setTitle(e.target.value)}/></label>
      <button className="primary min-h-11" type="submit" disabled={busy}>Prepare room</button>
    </form>}
    {room&&<div className="panel space-y-3">
      <h2>{room.title}</h2>
      {session?.roomId===room.id?<BroadcastCamera session={session}/>:<button className="button min-h-11" type="button" disabled={busy}
        onClick={()=>void action(()=>connect(room.id,room.status==='live',true))}>Connect camera and microphone</button>}
      {room.status==='preparing'&&<button className="primary min-h-11" type="button" disabled={busy||session?.roomId!==room.id}
        onClick={()=>void action(async()=>{
          const x=await send(endpoint,{action:'open_broadcast',roomId:room.id});if(x.state!=='live')throw Error();
          markLive();setRoom({...room,status:'live'});
        })}>Go Live</button>}
      {room.status==='live'&&<>
        <Link className="button min-h-11" href={'/live/'+room.id}>Open viewer room</Link>
        <button className="button min-h-11" type="button" disabled={busy} onClick={()=>void action(async()=>{
          const x=await send(endpoint,{action:'end_broadcast',roomId:room.id});
          if(x.state==='auction_in_progress'){setNote('End Live is unavailable until the current auction is settled.');return;}
          if(x.state!=='ended')throw Error();
          if(session?.roomId===room.id)await disconnect();
          setRoom(null);
        })}>End Live</button>
        <form className="flex flex-wrap items-end gap-2" onSubmit={prepareLot}>
          <label>Queued sneaker<select className="block w-full" value={lot} onChange={e=>setLot(e.target.value)}>
            {lots.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}
          </select></label>
          <label>Opening bid (USD)<input className="block w-full" inputMode="decimal" value={opening} onChange={e=>setOpening(e.target.value)} required/></label>
          <button className="primary min-h-11" type="submit" disabled={busy||!lots.length}>Prepare auction</button>
        </form>
        <DirectAuctionPanel roomId={room.id} role="host" livePilot/>
      </>}
    </div>}
    {note&&<p role="status">{note}</p>}
  </section>;
}
