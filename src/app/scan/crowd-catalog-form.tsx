'use client';

import {useEffect,useRef,useState} from 'react';
import {clipEmbedding} from '@/lib/smartscan-local';
import {scanDeadline} from './live-scan-gate';
import {readScanJson} from './scan-http';
import type {PendingScanMatch} from './live-lookup';

type Identity={brand:string|null;model:string|null;colorway:string|null;styleCode?:string|null;sku?:string|null};
export const crowdReviewLabel=(status:string)=>status==='locked'?'Admin approved and locked.':status==='promoted'?'Verified by community approval.':
  status==='verified'?'Your approval is recorded. This entry is already verified.':status==='already_voted'?'Your review was already recorded.':'Review submitted.';
export async function submitCrowdFrame(photo:File,form:FormData,action:'vote'|'admin-lock',signal:AbortSignal,
  setSaving:()=>void,knownVector?:number[]){
  const limit=scanDeadline(signal,25_000);
  let vector=knownVector;
  const end=Date.now()+22_000;
  while(!vector&&!limit.aborted&&Date.now()<end){
    vector=await clipEmbedding(photo,limit,'center');
    if(!vector)await new Promise(resolve=>setTimeout(resolve,400));
  }
  if(!vector||limit.aborted)throw new Error('The on-device model isn’t ready. Try this frame again.');
  form.set('photo',photo);
  form.set('vector',JSON.stringify(vector));
  form.set('action',action);
  setSaving();
  const response=await fetch('/api/smartscan/crowd',{method:'POST',body:form,signal:scanDeadline(signal,35_000)});
  return readScanJson<{state:string;approvals?:number;guest?:boolean}>(response,'Checking the catalog submission');
}

export function CrowdCatalogForm({photo,match,pending,canLock,onIndexed,onEdit}:{photo:File;match?:Identity;pending?:PendingScanMatch;canLock:boolean;onIndexed:()=>void;onEdit:()=>void}){
  const identity=match??pending;
  const [editing,setEditing]=useState(!identity||!identity.colorway);
  const [adminCheck,setAdminCheck]=useState(false);
  const [state,setState]=useState<'idle'|'embedding'|'saving'|'done'|'error'>('idle');
  const [message,setMessage]=useState('');
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[]);
  const busy=state==='embedding'||state==='saving';
  const recent=state==='done';
  return <form aria-label="Identify Sneaker" className="grid gap-2 rounded-xl border border-[#006BB6]/60 bg-zinc-950 p-3" onSubmit={async event=>{
    event.preventDefault();
    if(active.current||recent)return;
    const submitter=(event.nativeEvent as SubmitEvent).submitter;
    const action=submitter instanceof HTMLButtonElement&&submitter.value==='admin-lock'?'admin-lock':'vote';
    const form=new FormData(event.currentTarget);
    if(action==='admin-lock'&&!adminCheck){setState('error');setMessage('Confirm that you verified the exact shoe first.');return;}
    const controller=new AbortController();
    active.current=controller;
    try{
      setState('embedding');
      setMessage('Checking the captured shoe…');
      if(adminCheck)form.set('identity_verified','on');
      const result=await submitCrowdFrame(photo,form,action,controller.signal,()=>setState('saving'));
      if(['locked','promoted'].includes(result.state))onIndexed();
      setState('done');
      setMessage((action==='vote'&&result.state==='locked'?'This identity is locked by the catalog administrator.':crowdReviewLabel(result.state))+(result.guest?' Sign in and verify your email to count toward approval.':
        result.state==='pending'&&typeof result.approvals==='number'?' '+result.approvals+' of 50 verified approvals.':''));
    }catch(error){
      if(!controller.signal.aborted){setState('error');setMessage(error instanceof Error?error.message:'Could not submit this scan.');}
    }finally{controller.abort();active.current=null;}
  }}>
    <h2 className="!text-base">{identity&&!editing?'Review this sneaker':'Identify Sneaker'}</h2>
    {pending&&!match&&<p className="text-sm text-amber-200">Pending catalog match: {[pending.brand,pending.model,pending.colorway].filter(Boolean).join(' · ')}. {pending.approvals} of 50 verified approvals.</p>}
    {editing?<>
      <label>Brand<input name="brand" maxLength={64} defaultValue={identity?.brand??''} required disabled={busy||recent}/></label>
      <label>Model<input name="model" maxLength={100} defaultValue={identity?.model??''} required disabled={busy||recent}/></label>
      <label>Colorway<input name="colorway" maxLength={100} defaultValue={identity?.colorway??''} required disabled={busy||recent}/></label>
      <label>SKU (optional)<input name="sku" maxLength={64} defaultValue={match?.styleCode??pending?.sku??''} disabled={busy||recent}/></label>
    </>:<>
      <input type="hidden" name="brand" value={identity?.brand??''}/>
      <input type="hidden" name="model" value={identity?.model??''}/>
      <input type="hidden" name="colorway" value={identity?.colorway??''}/>
      <input type="hidden" name="sku" value={match?.styleCode??pending?.sku??''}/>
      <button type="button" className="min-h-11 justify-self-start" onClick={()=>{setEditing(true);onEdit();}} disabled={busy||recent}>Edit Sneaker</button>
    </>}
    <p className="text-xs text-[#e1edf8]">Submitting sends this frame to SoldKicks to check that it shows a clear shoe. The photo isn’t retained or published. Crop out people and private details by retaking the scan.</p>
    {!canLock&&<p className="text-xs text-[#e1edf8]">Only one approval per verified account counts. Guests can suggest a pair. Catalog approval does not prove authenticity.</p>}
    {canLock&&<label><input type="checkbox" checked={adminCheck} onChange={event=>setAdminCheck(event.currentTarget.checked)} disabled={busy||recent}/> I checked the exact brand, model, colorway and SKU if present.</label>}
    <div className="flex flex-wrap gap-2">
      <button className="primary min-h-11" disabled={busy||recent} type="submit" value="vote">{identity&&!editing?'Approve':'Submit for Catalog Review'}</button>
      {canLock&&<button className="min-h-11" disabled={busy||recent||!adminCheck} value="admin-lock" type="submit">Admin Approve &amp; Lock</button>}
    </div>
    {message&&<p role={state==='error'?'alert':'status'}>{message}</p>}
  </form>;
}
