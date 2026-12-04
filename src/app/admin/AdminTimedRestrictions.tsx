'use client';

import {useId,useRef,useState} from 'react';
import {
  durationLabels,restrictionDurations,restrictionScopes,scopeLabels,
  type RestrictionDuration,type RestrictionScope,type RestrictionState,type RestrictionStatus,
} from '@/lib/moderation-notice-policy';
import {adminModeration} from './admin-moderation-client';

type RestrictionResult=RestrictionStatus&{roomResults?:Array<{remoteState?:string}>};

export default function AdminTimedRestrictions({userId,initial}:{userId:string;initial:RestrictionState}){
  const id=useId();
  const gate=useRef(false);
  const [restrictions,setRestrictions]=useState(initial);
  const [scope,setScope]=useState<RestrictionScope>('live');
  const [duration,setDuration]=useState<RestrictionDuration>('1h');
  const [reason,setReason]=useState('');
  const [confirm,setConfirm]=useState<RestrictionDuration|'lift'|null>(null);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  const active=restrictions[scope].active;
  const valid=reason.trim().length>=3;

  async function apply(){
    if(!confirm||!valid||gate.current)return;
    gate.current=true;setBusy(true);setStatus('');
    try{
      const result=await adminModeration<RestrictionResult>({action:'set_restriction',userId,restriction:scope,duration:confirm,reason:reason.trim()});
      setRestrictions(current=>({...current,[scope]:{active:result.active,startedAt:result.startedAt,
        expiresAt:result.expiresAt,permanent:result.permanent}}));
      const pending=result.roomResults?.some(room=>room.remoteState==='pending');
      setStatus(confirm==='lift'?'Restriction lifted.':pending
        ?'Restriction applied and notice queued. Broadcast shutdown is still awaiting confirmation.'
        :'Restriction applied. The account notice and email were queued.');
      setConfirm(null);setReason('');
    }catch(error){setStatus((error as Error).message);}
    finally{gate.current=false;setBusy(false);}
  }

  return <section className="min-w-0 space-y-3 rounded-lg border border-[#006BB6] p-3" aria-labelledby={id}
    onKeyDown={event=>{if(event.key==='Escape'&&!busy&&confirm){event.preventDefault();setConfirm(null);}}}>
    <h3 id={id} className="font-semibold">Account restrictions</h3>
    <ul className="flex flex-wrap gap-2 text-sm">
      {restrictionScopes.map(key=>{
        const row=restrictions[key];
        return <li key={key} className={'rounded-md border px-2 py-1 '+(row.active?'border-[#F58426] text-orange-200':'border-zinc-700 text-zinc-300')}>
          {scopeLabels[key]}: {row.active?row.expiresAt?<time dateTime={row.expiresAt}>{new Date(row.expiresAt).toUTCString()}</time>:'Permanent':'Not restricted'}
        </li>;
      })}
    </ul>
    <p className="muted text-xs">Existing orders, account notices, and support stay available during a full ban.</p>
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      <div className="min-w-0 text-sm"><label htmlFor={id+'-scope'}>Restriction</label>
        <select id={id+'-scope'} className="w-full min-w-0" value={scope} disabled={busy||!!confirm} onChange={event=>setScope(event.target.value as RestrictionScope)}>
          {restrictionScopes.map(key=><option value={key} key={key}>{scopeLabels[key]}</option>)}
        </select>
      </div>
      <div className="min-w-0 text-sm"><label htmlFor={id+'-duration'}>Duration</label>
        <select id={id+'-duration'} className="w-full min-w-0" value={duration} disabled={busy||!!confirm} onChange={event=>setDuration(event.target.value as RestrictionDuration)}>
          {restrictionDurations.map(key=><option value={key} key={key}>{durationLabels[key]}</option>)}
        </select>
      </div>
    </div>
    <label className="block min-w-0 text-sm">Reason sent to the user
      <input className="w-full min-w-0" value={reason} maxLength={240} onChange={event=>setReason(event.target.value)} disabled={busy||!!confirm}/>
    </label>
    {!confirm?<div className="flex flex-wrap gap-2">
      <button type="button" className="min-h-11" disabled={!valid||busy} onClick={()=>setConfirm(duration)}>{active?'Update restriction':'Apply restriction'}</button>
      {active&&<button type="button" className="min-h-11" disabled={!valid||busy} onClick={()=>setConfirm('lift')}>Lift restriction</button>}
    </div>:<div className="space-y-2 rounded-md border border-[#F58426] p-2">
      <p className="text-sm">{confirm==='lift'?'Lift '+scopeLabels[scope]+'?':'Apply '+scopeLabels[scope]+' for '+durationLabels[confirm]+'?'} Your reason will be recorded.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11" disabled={busy} onClick={()=>setConfirm(null)}>Cancel</button>
        <button type="button" className="min-h-11" disabled={busy} onClick={()=>void apply()}>{busy?'Saving…':confirm==='lift'?'Confirm lift':'Confirm restriction'}</button>
      </div>
    </div>}
    {status&&<p role="status" className="wrap-break-word text-sm">{status}</p>}
  </section>;
}
