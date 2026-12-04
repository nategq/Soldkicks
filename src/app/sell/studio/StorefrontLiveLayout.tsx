'use client';

import {useState,type FormEvent} from 'react';
import {storefrontLiveLabels,storefrontLivePosition,storefrontLivePositions,type StorefrontLivePosition} from '@/lib/storefront';
import {saveStorefrontLivePosition} from '@/app/sellers/[id]/storefront-settings';

export default function StorefrontLiveLayout({initial}:{initial:StorefrontLivePosition}){
  const [position,setPosition]=useState(initial);
  const [saved,setSaved]=useState(initial);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    setBusy(true);
    setNote('');
    try {
      const result=await saveStorefrontLivePosition(position);
      if(result.error) setNote(result.error);
      else{setSaved(position);setNote('Storefront video placement saved.');}
    }catch{setNote('Your storefront layout could not be saved.');}
    finally{setBusy(false);}
  }
  return <details className="panel">
    <summary className="cursor-pointer font-semibold">Storefront live video layout</summary>
    <form className="mt-3 space-y-3" onSubmit={submit}>
      <p className="muted">Choose where the stream appears on your public storefront when you’re live.</p>
      <label className="block max-w-sm">Live video placement
        <select value={position} disabled={busy} onChange={event=>{setPosition(storefrontLivePosition(event.target.value));setNote('');}}>
          {storefrontLivePositions.map(value=><option key={value} value={value}>{storefrontLiveLabels[value]}</option>)}
        </select>
      </label>
      <button type="submit" className="primary" disabled={busy||position===saved}>{busy?'Saving…':'Save layout'}</button>
      <p role="status">{note}</p>
    </form>
  </details>;
}
