'use client';
import {useState} from 'react';
import {dollars} from '@/lib/market';
import {projectOpenAuctionObservation} from '@/lib/soldkicks-open-auction-observation.mjs';

type Snapshot=NonNullable<ReturnType<typeof projectOpenAuctionObservation>>;

export default function Observation({initial}:{initial:Snapshot}){
  const [draft,setDraft]=useState(initial);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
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
  return <div className="panel space-y-3" aria-label="Auction draft read-only status">
    <h1>Auction draft</h1>
    <p role="status">{draft.state==='preparing'?'Draft prepared':draft.state==='expired'?'Draft expired':'Draft retired'}</p>
    <p>Opening bid: {dollars(draft.openingCents)}</p>
    <p className="muted">Read-only. No timer, bidding, or payments are active.</p>
    <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void refresh()}>{busy?'Refreshing…':'Refresh status'}</button>
    {notice&&<p role="alert">{notice}</p>}
  </div>;
}
