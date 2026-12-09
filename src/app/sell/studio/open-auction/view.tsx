'use client';
import {useState} from 'react';
import {dollars} from '@/lib/market';
import {projectOpenAuctionObservation} from '@/lib/soldkicks-open-auction-observation.mjs';

type Snapshot=NonNullable<ReturnType<typeof projectOpenAuctionObservation>>;

export default function Observation({initial,canRetire=false}:{initial:Snapshot;canRetire?:boolean}){
  const [draft,setDraft]=useState(initial);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [confirming,setConfirming]=useState(false);
  async function refresh(){
    setBusy(true);setNotice('');
    try{
      const q=new URLSearchParams({roomId:initial.roomId,roundId:initial.roundId});
      const r=await fetch('/api/live/open-seller-auction/observe?'+q,{cache:'no-store'});
      const state=r.ok?projectOpenAuctionObservation(await r.json(),{roomId:initial.roomId,roundId:initial.roundId}):null;
      if(!state){setNotice('This auction draft is no longer available.');return;}
      setDraft(state);
    }catch{setNotice('Could not refresh the draft. Try again.');}
    finally{setBusy(false);}
  }
  async function retire(){
    if(!canRetire||busy||!confirming)return;
    setBusy(true);setNotice('');
    try{
      const r=await fetch('/api/live/open-seller-auction/prepare',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action:'retire',roomId:draft.roomId,roundId:draft.roundId})});
      const x=r.ok?await r.json():null;
      if(x?.state!=='retired'||x.roomId!==draft.roomId||x.roundId!==draft.roundId||x.paymentsEnabled!==false){
        setNotice('Could not retire this draft. Refresh its status before trying again.');
        return;
      }
      setDraft(previous=>({...previous,state:'retired'}));
      setConfirming(false);
    }catch{setNotice('Could not confirm retirement. Refresh its status before trying again.');}
    finally{setBusy(false);}
  }
  return <div className="panel space-y-3" aria-label="Auction draft status">
    <h1>Auction draft</h1>
    <p role="status">{draft.state==='preparing'?'Draft prepared':draft.state==='expired'?'Draft expired':'Draft retired'}</p>
    <p>Opening bid: {dollars(draft.openingCents)}</p>
    <p className="muted">No timer, bidding, or payments are active.</p>
    <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void refresh()}>{busy?'Refreshing…':'Refresh status'}</button>
    {canRetire&&draft.state!=='retired'&&(confirming?<div className="space-y-2">
      <p>This retires the draft only. Your sneaker stays in the queue.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void retire()}>Confirm retirement</button>
        <button type="button" className="button min-h-11" disabled={busy} onClick={()=>setConfirming(false)}>Keep draft</button>
      </div>
    </div>:<button type="button" className="button min-h-11" disabled={busy} onClick={()=>setConfirming(true)}>Retire draft</button>)}
    {notice&&<p role="alert">{notice}</p>}
  </div>;
}
