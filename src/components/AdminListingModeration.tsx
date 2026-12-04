'use client';

import {createContext,useContext,useState,useRef,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {send} from '@/lib/market';

export const AdminModerationEnabled=createContext(false);
export const AdminModerationProvider=AdminModerationEnabled.Provider;

const reasons=[
  ['non_sneaker','Non-sneaker'],
  ['prohibited','Prohibited item'],
  ['misleading','Misleading listing'],
  ['counterfeit','Suspected counterfeit'],
  ['other','Other rules violation'],
] as const;

export default function AdminRemoveListing({listingId,compact=false,onRemoved}:{
  listingId:string;compact?:boolean;onRemoved?:()=>void;
}){
  const enabled=useContext(AdminModerationEnabled);
  return enabled?<ListingControl listingId={listingId} compact={compact} onRemoved={onRemoved}/>:null;
}

export function AdminModeratableCard({listingId,children}:{listingId:string;children:ReactNode}){
  const enabled=useContext(AdminModerationEnabled);
  return enabled?<div className="min-w-0 space-y-1">{children}<ListingControl listingId={listingId} compact/></div>:children;
}

function ListingControl({listingId,compact,onRemoved}:{listingId:string;compact:boolean;onRemoved?:()=>void}){
  const router=useRouter();
  const locked=useRef(false);
  const [busy,setBusy]=useState(false);
  const [reason,setReason]=useState<(typeof reasons)[number][0]>('non_sneaker');
  const [note,setNote]=useState('');
  const [hidden,setHidden]=useState(false);
  async function remove(){
    if(locked.current||hidden)return;
    locked.current=true;setBusy(true);setNote('');
    try{
      const result=await send('admin/moderation',{
        action:'remove_listing',listingId,reason:reasons.find(r=>r[0]===reason)?.[1],
      });
      if(result?.ok!==true)throw new Error('Listing removal could not be verified.');
      setHidden(true);
      onRemoved?.();
      router.refresh();
    }catch(error){setNote(error instanceof Error?error.message:'Could not remove the listing.');}
    finally{locked.current=false;setBusy(false);}
  }
  if(hidden)return <p role="status" className="text-xs text-orange-300">Listing removed. Order records kept.</p>;
  return <div aria-label="Admin listing moderation" className={'pointer-events-auto space-y-1 rounded-lg border border-orange-700/60 bg-zinc-950 '+(compact?'p-1.5':'p-2')}>
    <label className="block text-xs text-orange-200">Removal reason
      <select aria-label="Removal reason" disabled={busy} value={reason}
        onChange={e=>setReason(e.target.value as typeof reason)} className="w-full min-w-0 max-w-full !text-xs">
        {reasons.map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <button type="button" disabled={busy} onClick={()=>void remove()} className={'min-h-11 border-orange-700 text-orange-200 '+(compact?'w-full !px-1.5 !text-xs':'')}>
      {busy?'Removing…':'Remove Listing'}
    </button>
    {note&&<p role="alert" className="wrap-break-word text-xs">{note}</p>}
  </div>;
}
