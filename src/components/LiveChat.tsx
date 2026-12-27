'use client';
import {useCallback,useEffect,useEffectEvent,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import type {Room} from '@/lib/market';
import {
  canHostModerate,checkSpamThrottle,containsPrivatePaymentData,liveSystemMessage,maskPrivatePaymentData,
} from '@/lib/community-rooms.mjs';

type Message={id:number;author_id:string;body:string;author:{username:string}|null};
type BlockedMember={id:string;username:string};
type SystemLine={key:number;event:string};

/**
 * Live chat with viewer presence, system messages, and Phase 12 moderation.
 *
 * - Presence uses an opaque per-tab session key and a generic role marker only.
 *   No user id, username, or payment data is ever put in presence state, and
 *   only signed-in members join presence or chat.
 * - Block is local-first (hides the member on this device immediately).
 * - Report and host moderation call Phase 12 RPCs from the release-candidate
 *   SQL, which is NOT applied yet, so they stay behind
 *   `phase12ModerationEnabled` (default false). The live-room and studio
 *   pages pass it from the SOLDKICKS_COMMUNITY_PHASE12 +
 *   SOLDKICKS_LIVE_PHASE12_MODERATION double gate; both stay off until the
 *   SQL is applied and its database flags are turned on. Block works
 *   local-first either way.
 * - System messages are allowlisted templates; they never carry usernames,
 *   amounts, order, or payment details.
 */
export default function LiveChat({room,userId,phase12ModerationEnabled=false}:{
  room:Room;userId:string|null;phase12ModerationEnabled?:boolean;
}){
  const [hostId,setHostId]=useState<string|null>(null);
  useEffect(()=>{let active=true;void browserDb().from('live_streams').select('seller_id').eq('id',room.id).single().then(({data})=>{if(active)setHostId(data?.seller_id??null);});return ()=>{active=false;};},[room.id]);
  const [messages,setMessages]=useState<Message[]>([]);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [refreshVersion,setRefreshVersion]=useState(0);
  const [viewerCount,setViewerCount]=useState<number|null>(null);
  const [blocked,setBlocked]=useState<BlockedMember[]>([]);
  const [reportTarget,setReportTarget]=useState<Message>();
  const [reportReason,setReportReason]=useState('');
  const [systemLines,setSystemLines]=useState<SystemLine[]>([]);
  const sendHistory=useRef<Array<{at:number;body:string}>>([]);
  const systemKey=useRef(0);
  const isHost=Boolean(userId&&hostId&&userId===hostId);

  const addSystemLine=useCallback((event:string)=>{
    if(!liveSystemMessage(event))return;
    systemKey.current+=1;
    const key=systemKey.current;
    setSystemLines(current=>[...current.slice(-4),{key,event}]);
  },[]);
  const onRefresh=useEffectEvent(()=>setRefreshVersion(version=>version+1));
  const onDeleted=useEffectEvent((id:unknown)=>{
    if(id==null||!messages.some(message=>String(message.id)===String(id)))return;
    addSystemLine('message-removed');
    setMessages(current=>current.filter(message=>String(message.id)!==String(id)));
  });

  useEffect(()=>{
    addSystemLine(room.status==='live'?'chat-open':'chat-closed');
  },[room.id,room.status,addSystemLine]);

  useEffect(()=>{
    const client=browserDb();
    const channel=client.channel('live-chat-'+room.id)
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'live_chat',filter:'stream_id=eq.'+room.id},()=>onRefresh())
      .on('postgres_changes',{event:'DELETE',schema:'public',table:'live_chat'},payload=>onDeleted(payload.old.id))
      .subscribe(status=>{if(status==='SUBSCRIBED')onRefresh();});
    const poll=setInterval(()=>onRefresh(),10000);
    return ()=>{clearInterval(poll);void client.removeChannel(channel);};
  },[room.id]);

  // Signed-in viewer presence. The presence key is random per tab, so the
  // count cannot be used to identify or follow a member.
  useEffect(()=>{
    if(!userId||room.status!=='live'){queueMicrotask(()=>setViewerCount(null));return;}
    const client=browserDb();
    const sessionKey=globalThis.crypto?.randomUUID?.()??('tab-'+Math.random().toString(36).slice(2));
    const channel=client.channel('live-presence-'+room.id,{config:{presence:{key:sessionKey}}});
    channel.on('presence',{event:'sync'},()=>{
      setViewerCount(Object.keys(channel.presenceState()).length);
    });
    channel.subscribe(status=>{
      if(status==='SUBSCRIBED')void channel.track({role:'viewer',online_at:new Date().toISOString()});
    });
    return ()=>{setViewerCount(null);void channel.untrack().finally(()=>client.removeChannel(channel));};
  },[room.id,room.status,userId]);

  useEffect(()=>{
    let active=true;
    void browserDb().from('live_chat').select('id,author_id,body,author:marketplace_profiles(username)')
      .eq('stream_id',room.id).order('id',{ascending:false}).limit(50).then(({data})=>{
        if(active&&data)setMessages((data as unknown as Message[]).reverse());
      });
    return ()=>{active=false;};
  },[room.id,refreshVersion,addSystemLine,room.status]);

  useEffect(()=>{
    queueMicrotask(()=>{
      if(!userId){setBlocked([]);return;}
      try{
        const raw=window.localStorage.getItem('soldkicks-live-blocked:'+userId);
        const saved=raw?JSON.parse(raw) as unknown:null;
        setBlocked(Array.isArray(saved)?saved.filter((entry):entry is BlockedMember=>
          Boolean(entry)&&typeof (entry as BlockedMember).id==='string'&&typeof (entry as BlockedMember).username==='string').slice(0,100):[]);
      }catch{setBlocked([]);}
    });
  },[userId]);

  function saveBlocked(next:BlockedMember[]){
    setBlocked(next);
    if(!userId)return;
    try{window.localStorage.setItem('soldkicks-live-blocked:'+userId,JSON.stringify(next));}catch{/* Local block still applies this session. */}
  }

  function displayName(message:Message){
    return message.author?.username&&!/^kicks_[a-f0-9]{24,}$/i.test(message.author.username)
      ?message.author.username:'Sole'+message.author_id.replaceAll('-','').slice(0,8);
  }

  async function blockMember(message:Message){
    const member={id:message.author_id,username:displayName(message)};
    saveBlocked([...blocked.filter(entry=>entry.id!==member.id),member]);
    if(!phase12ModerationEnabled){
      setNote('@'+member.username+' blocked on this device.');
      return;
    }
    const {error}=await browserDb().rpc('phase12_live_chat_block',{p_target:member.id,p_active:true});
    setNote(error
      ?'@'+member.username+' blocked on this device. Server block is not available yet.'
      :'@'+member.username+' blocked.');
  }

  async function unblockMember(member:BlockedMember){
    saveBlocked(blocked.filter(entry=>entry.id!==member.id));
    if(phase12ModerationEnabled){
      await browserDb().rpc('phase12_live_chat_block',{p_target:member.id,p_active:false});
    }
    setNote('@'+member.username+' unblocked.');
  }

  async function sendReport(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!reportTarget||!phase12ModerationEnabled)return;
    setBusy(true);
    try{
      const {error}=await browserDb().rpc('phase12_live_chat_report',{
        p_stream:room.id,p_message:reportTarget.id,p_reason:reportReason.trim(),
      });
      if(error)throw error;
      setReportTarget(undefined);setReportReason('');
      addSystemLine('report-received');
      setNote('');
    }catch{setNote('Report could not be sent. Please try again later.');}
    finally{setBusy(false);}
  }

  async function hostAct(action:'remove-message'|'mute-author'|'unmute-author',message:Message){
    if(!phase12ModerationEnabled||!canHostModerate({viewerId:userId,hostId,targetId:message.author_id,action}))return;
    setBusy(true);
    try{
      const {error}=await browserDb().rpc('phase12_live_chat_host_act',{
        p_stream:room.id,p_action:action,p_message:message.id,p_target:message.author_id,p_reason:null,
      });
      if(error)throw error;
      if(action==='remove-message'){
        setMessages(current=>current.filter(entry=>entry.id!==message.id));
        addSystemLine('message-removed');
      }else{
        addSystemLine(action==='mute-author'?'author-muted':'author-unmuted');
      }
      setNote('');
    }catch{setNote('Host moderation is not available yet.');}
    finally{setBusy(false);}
  }

  async function chat(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    const body=String(new FormData(form).get('body')).trim();
    if(!userId||!body||room.status!=='live')return;
    if(containsPrivatePaymentData(body)){
      setNote('Never share card, bank, or payment details in chat.');
      return;
    }
    const throttle=checkSpamThrottle(sendHistory.current,body);
    if(!throttle.allowed){
      setNote(throttle.reason==='duplicate'
        ?'That message was just sent.'
        :'Slow down before sending another message.');
      return;
    }
    setBusy(true);
    try{
      const {error}=await browserDb().from('live_chat').insert({stream_id:room.id,author_id:userId,body});
      if(error)throw error;
      sendHistory.current=[...sendHistory.current.slice(-19),{at:Date.now(),body}];
      form.reset();
      setRefreshVersion(version=>version+1);
      setNote('');
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }

  const visible=messages.filter(message=>!blocked.some(entry=>entry.id===message.author_id));
  return <div className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>Live Chat</h2>
      {viewerCount!==null&&<p className="muted text-sm" aria-label="Viewers in chat now">{viewerCount} {viewerCount===1?'viewer':'viewers'} here now</p>}
    </div>
    <ul className="max-h-64 space-y-2 overflow-auto break-words" aria-live="polite">
      {systemLines.map(line=><li key={line.key} className="muted text-sm italic">{liveSystemMessage(line.event)}</li>)}
      {visible.map(m=><li key={m.id}>
        <b className={m.author_id===hostId?'text-emerald-400':'text-sky-400'}>@{displayName(m)} <span className="text-xs">{m.author_id===hostId?'HOST':'VIEWER'}</span></b>{' '}
        <span className="text-white">{maskPrivatePaymentData(m.body)}</span>
        {userId&&m.author_id!==userId&&<span className="ml-2 inline-flex flex-wrap gap-1">
          {phase12ModerationEnabled&&<button type="button" className="min-h-11 px-2 text-xs" disabled={busy}
            onClick={()=>{setReportTarget(m);setReportReason('');}}>Report</button>}
          <button type="button" className="min-h-11 px-2 text-xs" disabled={busy} onClick={()=>void blockMember(m)}>Block</button>
        </span>}
        {phase12ModerationEnabled&&isHost&&<span className="ml-2 inline-flex flex-wrap gap-1">
          <button type="button" className="min-h-11 px-2 text-xs" disabled={busy}
            onClick={()=>void hostAct('remove-message',m)}>Remove</button>
          {m.author_id!==hostId&&<>
            <button type="button" className="min-h-11 px-2 text-xs" disabled={busy}
              onClick={()=>void hostAct('mute-author',m)}>Mute author</button>
            <button type="button" className="min-h-11 px-2 text-xs" disabled={busy}
              onClick={()=>void hostAct('unmute-author',m)}>Unmute author</button>
          </>}
        </span>}
      </li>)}
    </ul>
    {reportTarget&&phase12ModerationEnabled&&<form onSubmit={sendReport} className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1">Report @{displayName(reportTarget)}
        <input className="w-full" value={reportReason} minLength={3} maxLength={300} required
          onChange={event=>setReportReason(event.currentTarget.value)} placeholder="Reason (no personal details)"/></label>
      <button className="min-h-11" disabled={busy}>Send report</button>
      <button type="button" className="min-h-11" onClick={()=>setReportTarget(undefined)}>Cancel</button>
    </form>}
    {blocked.length>0&&<p className="muted text-sm">Blocked on this device: {blocked.map(member=>
      <button key={member.id} type="button" className="min-h-10 p-1 text-xs underline"
        onClick={()=>void unblockMember(member)}>Unblock @{member.username}</button>)}</p>}
    {room.status==='live'&&(userId?<form onSubmit={chat} className="flex flex-wrap gap-2"><input className="min-w-0 flex-1 basis-40" aria-label="Chat message" maxLength={300} name="body" required/><button disabled={busy}>Send</button></form>:<Link href="/login" className="underline">Log in to chat</Link>)}
    {room.status==='ended'&&<p role="status">Chat is closed. This stream has ended.</p>}
    {note&&<p role="status">{note}</p>}
  </div>;
}
