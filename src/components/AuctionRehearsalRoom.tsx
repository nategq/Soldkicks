'use client';
import {useRef,useState,type FormEvent} from 'react';
import AuctionRehearsalVideo from '@/components/AuctionRehearsalVideo';
import AuctionRehearsalChat from '@/components/AuctionRehearsalChat';
import DirectAuctionPanel from '@/components/DirectAuctionPanel';
import {rehearsalHostBody,rehearsalRoomId} from '@/lib/soldkicks-auction-rehearsal-room.mjs';

export default function AuctionRehearsalRoom({role}:{role:'host'|'viewer'}){
  const [opening,setOpening]=useState('5.00');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const active=useRef(false);
  async function hostAction(action:'open_broadcast'|'prepare'){
    if(role!=='host'||active.current)return;
    const body=rehearsalHostBody(action,opening);
    if(!body){setNotice('Enter an opening bid between $5.00 and $10,000.00.');return;}
    active.current=true;setBusy(true);setNotice('');
    try{
      const r=await fetch('/api/live/direct-auction',{method:'POST',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const result=await r.json();
      if(r.ok&&result.state==='live')setNotice('Test bidding room open. Both test buyers can now join this URL.');
      else if(r.ok&&result.state==='preparing')setNotice('Test lot prepared. Wait until both test buyers are ready before starting.');
      else if(r.ok&&result.state==='existing_preparation')setNotice('A prior test round already exists. Use the round controls below.');
      else setNotice('That action was not accepted. Open the room first, then prepare the test lot when no round is active.');
    }catch{setNotice('We could not confirm the action. Check the current round before retrying.');}
    finally{active.current=false;setBusy(false);}
  }
  function prepare(e:FormEvent<HTMLFormElement>){e.preventDefault();void hostAction('prepare');}
  return <div className="mx-auto max-w-3xl space-y-4">
    <header className="panel space-y-2">
      <h1>Private auction rehearsal</h1>
      <p>Stripe Sandbox only. Use test cards and fictional shipping details. No real payments.</p>
      <p>Video and chat use separate private test connections. Do not share personal information.</p>
    </header>
    <section className="panel space-y-2" aria-label="Pinned test lot">
      <h2>Pinned test lot</h2>
      <p>SoldKicks Sandbox sneaker. Test inventory only; nothing will ship.</p>
    </section>
    {role==='host'?<section className="panel space-y-3" aria-label="Rehearsal host controls">
      <button type="button" className="primary min-h-11" onClick={()=>void hostAction('open_broadcast')} disabled={busy}>Open test room</button>
      <form onSubmit={prepare} className="flex flex-wrap items-end gap-2">
        <label>Opening test bid (USD)<input className="block w-full" type="text" inputMode="decimal" value={opening}
          onChange={e=>setOpening(e.target.value)} required/></label>
        <button type="submit" className="primary min-h-11" disabled={busy}>Prepare test lot</button>
      </form>
      {notice&&<p role="status">{notice}</p>}
    </section>:<p>When the host prepares the lot, your card and shipping setup will appear below.</p>}
    <div className="grid items-start gap-4 md:grid-cols-2"><AuctionRehearsalVideo role={role}/><AuctionRehearsalChat/></div>
    <DirectAuctionPanel roomId={rehearsalRoomId} role={role} showSandboxReceipt/>
  </div>;
}
