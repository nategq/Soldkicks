'use client';

import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import type {HostShow} from '@/lib/scheduled-live-shows';

export default function ShowManager({shows}:{shows:HostShow[]}){
  const router=useRouter();
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  async function change(body:{action:'create';title:string;at:string}|{action:'arm'|'disarm'|'cancel';id:string}){
    setBusy(true);setStatus('');
    try{
      const r=await fetch('/api/live-shows',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const result=await r.json() as {ok?:boolean;error?:string};
      if(!r.ok||result.ok!==true)throw new Error(result.error||'Could not update your show.');
      setStatus(body.action==='create'?'Show scheduled.':body.action==='arm'?'Selected for your next broadcast.':
        body.action==='disarm'?'No longer selected for the next broadcast.':'Show canceled.');
      router.refresh();
      return true;
    }catch(error){setStatus(error instanceof Error?error.message:'Could not update your show.');return false;}
    finally{setBusy(false);}
  }
  async function schedule(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget, source=new FormData(form);
    const when=new Date(String(source.get('scheduledAt')??''));
    if(!Number.isFinite(when.getTime())){setStatus('Choose a valid date and start time.');return;}
    if(await change({action:'create',title:String(source.get('title')??''),at:when.toISOString()}))form.reset();
  }
  return <div className="space-y-4">
    <form className="panel space-y-3" onSubmit={e=>void schedule(e)}>
      <label className="block">Show title<input className="mt-1 block w-full" name="title" required maxLength={80}/></label>
      <label className="block">Start time (your device time zone)<input type="datetime-local" className="mt-1 block w-full" name="scheduledAt" required/></label>
      <button type="submit" className="button primary min-h-11" disabled={busy}>Schedule show</button>
    </form>
    {status&&<p role="status">{status}</p>}
    <p className="muted">Within two hours of the start time, select the show for your next broadcast. Alerts are sent only after you actually go live in Seller Studio.</p>
    {shows.length>0&&<ul className="space-y-2">{shows.map(show=><li key={show.id} className="panel space-y-2">
      <h2 className="break-words text-lg font-semibold">{show.title}</h2>
      <p className="muted"><time dateTime={show.scheduled_at}>{new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/New_York'}).format(new Date(show.scheduled_at))} ET</time>{show.armed?' · Next broadcast':''}</p>
      <div className="flex flex-wrap gap-2"><button type="button" className="button min-h-11" disabled={busy}
        onClick={()=>void change({action:show.armed?'disarm':'arm',id:show.id})}>{show.armed?'Deselect':'Use for my next broadcast'}</button>
        <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void change({action:'cancel',id:show.id})}>Cancel show</button></div>
    </li>)}</ul>}
  </div>;
}
