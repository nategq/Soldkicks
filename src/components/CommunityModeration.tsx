'use client';
import {useState,type FormEvent} from 'react';
import {communityRequest} from './Community';

type Message={id:string;messageId:string;authorId:string;username:string;body:string;createdAt:string;listingId?:string|null};
type Report=Message&{reason:string};
type Queue={reports:Report[];messages:Message[]};
type Restriction='mute'|'suspend'|'ban'|'lift';
const labels:Record<Restriction,string>={mute:'Mute temporarily',suspend:'Kick temporarily (suspend chat access)',ban:'Ban from Community',lift:'Lift restriction'};

export default function CommunityModeration(){
  const [reports,setReports]=useState<Report[]>([]);
  const [messages,setMessages]=useState<Message[]>([]);
  const [pending,setPending]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [notice,setNotice]=useState('');
  const [target,setTarget]=useState<Message>();
  const [restriction,setRestriction]=useState<Restriction>('mute');
  const [duration,setDuration]=useState('60');
  const [reason,setReason]=useState('');
  async function refresh(){
    if(pending)return;
    setPending(true);
    try{const data=await communityRequest<Queue>('/api/community/moderation');setReports(data.reports);setMessages(data.messages);setLoaded(true);}
    catch(e){setNotice(e instanceof Error?e.message:'Could not load reports.');}
    finally{setPending(false);}
  }
  async function act(payload:object){
    if(pending)return;
    setPending(true);setNotice('');
    try{
      await communityRequest('/api/community/moderation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const data=await communityRequest<Queue>('/api/community/moderation');
      setReports(data.reports);setMessages(data.messages);setLoaded(true);setTarget(undefined);setNotice('Moderation action saved.');
    }catch(e){setNotice(e instanceof Error?e.message:'Unable to complete action.');}
    finally{setPending(false);}
  }
  function save(event:FormEvent){
    event.preventDefault();
    if(!target)return;
    if(restriction==='ban'&&!window.confirm('Ban this member from Community chat?'))return;
    void act({action:restriction,userId:target.authorId,...(restriction==='mute'||restriction==='suspend'?{durationMinutes:Number(duration)}:{}),...(reason.trim()?{reason:reason.trim()}:{})});
  }
  return <details className="panel space-y-3" onToggle={e=>{if(e.currentTarget.open&&!loaded)void refresh();}}>
    <summary className="min-h-11 cursor-pointer font-semibold">SoldKicks Community™ Moderation</summary>
    <p className="muted text-sm">Review recent messages and reports. Restrictions apply to Community chat only.</p>
    <button type="button" className="min-h-11" disabled={pending} onClick={()=>void refresh()}>Refresh messages and reports</button>
    <h2 className="font-semibold">Recent chat messages</h2>
    {loaded&&!messages.length&&<p>No recent messages.</p>}
    <div className="max-h-[40dvh] space-y-2 overflow-auto overscroll-contain">
      {messages.map(message=><article key={message.id} className="space-y-1 break-words rounded border border-zinc-700 p-2">
        <p className="font-semibold">@{message.username}</p>
        <p className="whitespace-pre-wrap text-sm">{message.body||'Attachment or listing shared.'}</p>
        {message.listingId&&<a href={'/marketplace?listing='+encodeURIComponent(message.listingId)} className="underline">View shared listing</a>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="min-h-11" disabled={pending} onClick={()=>{if(window.confirm('Remove this message from Community chat?'))void act({action:'remove',messageId:message.messageId});}}>Remove message</button>
          <button type="button" className="min-h-11" disabled={pending} onClick={()=>{setTarget(message);setReason('');}}>Restrict member</button>
        </div>
      </article>)}
    </div>
    <h2 className="font-semibold">Reported messages</h2>
    {loaded&&!reports.length&&<p>No open reports.</p>}
    <div className="max-h-[40dvh] space-y-2 overflow-auto overscroll-contain">
      {reports.map(report=><article key={report.id} className="space-y-1 break-words rounded border border-zinc-700 p-2">
        <p className="font-semibold">@{report.username}</p>
        <p className="whitespace-pre-wrap text-sm">{report.body||'Message no longer available.'}</p>
        <p className="muted text-sm">Report: {report.reason}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="min-h-11" disabled={pending} onClick={()=>{if(window.confirm('Remove this message from Community chat?'))void act({action:'remove',messageId:report.messageId});}}>Remove message</button>
          <button type="button" className="min-h-11" disabled={pending} onClick={()=>void act({action:'resolve',reportId:report.id})}>Resolve report</button>
          {report.authorId&&<button type="button" className="min-h-11" onClick={()=>{setTarget(report);setReason('');}}>Restrict member</button>}
        </div>
      </article>)}
    </div>
    {target&&<form className="space-y-2" onSubmit={save}>
      <p>Moderate @{target.username}</p>
      <label className="block">Action
        <select className="w-full" value={restriction} onChange={e=>setRestriction(e.currentTarget.value as Restriction)}>
          {Object.entries(labels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {(restriction==='mute'||restriction==='suspend')&&<label className="block">Duration
        <select className="w-full" value={duration} onChange={e=>setDuration(e.currentTarget.value)}>
          <option value="15">15 minutes</option><option value="60">1 hour</option><option value="1440">1 day</option><option value="10080">7 days</option>
        </select>
      </label>}
      <label className="block">Reason (no private details)<input className="w-full" value={reason} maxLength={180} onChange={e=>setReason(e.currentTarget.value)}/></label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="min-h-11" disabled={pending}>Apply action</button>
        <button type="button" className="min-h-11" onClick={()=>setTarget(undefined)}>Cancel</button>
      </div>
    </form>}
    <p role="status" className="text-sm text-sky-100">{notice}</p>
  </details>;
}
