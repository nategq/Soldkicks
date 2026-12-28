'use client';

// Phase 12 gated community extras (integration continuation §3): DM inbox
// and thread, server pin strip, server mute list, and server room search.
//
// Every section is behind its own server-reported gate (see phase12Gates in
// community-dm.mjs, fed from the GET /api/community `phase12` field). With
// all gates off -- the default -- this renders nothing and fetches nothing,
// so the legacy panel is unchanged. Signed-in only: without a viewer id it
// also renders nothing. Fetch payloads match the gated contract schemas in
// community-contract.ts; until the route wires those actions, a gate-on
// fetch failure degrades to a notice instead of breaking the panel.

import Link from 'next/link';
import {useEffect,useState,type FormEvent} from 'react';
import {
  anyPhase12Gate,dmBlockPayload,dmReadPayload,dmSendPayload,dmUnreadCount,dmUnreadTotal,
  muteAuthorPayload,muteRoomPayload,normalizeCommunityMessages,
  normalizeDmThreads,normalizeMuteList,pinPayload,roomSearchPath,
  type CommunityMessageRow,type DmThread,type MuteList,type Phase12Gates,
} from '@/lib/community-dm.mjs';
import {communityRoomLabel,containsPrivatePaymentData,type CommunityRoomId} from '@/lib/community-rooms.mjs';

async function request<T>(path:string,init?:RequestInit):Promise<T>{
  const res=await fetch(path,{...init,cache:'no-store'});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw new Error(typeof data?.error==='string'?data.error:'Community is temporarily unavailable.');
  return data as T;
}

function post(payload:object){
  return request('/api/community',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
}

export default function CommunityPhase12({gates,room,viewerId}:{
  gates:Phase12Gates;room:CommunityRoomId;viewerId?:string;
}){
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [threads,setThreads]=useState<DmThread[]|null>(null);
  const [activeThread,setActiveThread]=useState<DmThread>();
  const [threadMessages,setThreadMessages]=useState<CommunityMessageRow[]>([]);
  const [draft,setDraft]=useState('');
  const [pins,setPins]=useState<CommunityMessageRow[]|null>(null);
  const [mutes,setMutes]=useState<MuteList|null>(null);
  const [searchQuery,setSearchQuery]=useState('');
  const [searchResults,setSearchResults]=useState<CommunityMessageRow[]|null>(null);

  // Gate-off means no fetch: each effect returns before any request unless
  // its own gate is on and a member is signed in.
  useEffect(()=>{
    if(!viewerId||!gates.directMessages)return;
    let live=true;
    request('/api/community?view=dms')
      .then(data=>{if(live)setThreads(normalizeDmThreads(data));})
      .catch(()=>{if(live){setThreads([]);setNotice('Direct messages are temporarily unavailable.');}});
    return ()=>{live=false;};
  },[viewerId,gates.directMessages]);

  useEffect(()=>{
    if(!viewerId||!gates.pins)return;
    let live=true;
    request('/api/community?view=pins&room='+encodeURIComponent(room))
      .then(data=>{if(live)setPins(normalizeCommunityMessages(data));})
      .catch(()=>{if(live)setPins([]);});
    return ()=>{live=false;};
  },[viewerId,gates.pins,room]);

  useEffect(()=>{
    if(!viewerId||!gates.mute)return;
    let live=true;
    request('/api/community?view=mutes')
      .then(data=>{if(live)setMutes(normalizeMuteList(data));})
      .catch(()=>{if(live)setMutes({rooms:[],authors:[]});});
    return ()=>{live=false;};
  },[viewerId,gates.mute]);

  if(!viewerId||!anyPhase12Gate(gates))return null;

  async function openThread(thread:DmThread){
    if(thread.blocked||busy)return;
    setBusy(true);setNotice('');
    try{
      const data=await request('/api/community?view=dm&threadId='+encodeURIComponent(thread.id));
      const messages=normalizeCommunityMessages(data);
      setActiveThread(thread);
      setThreadMessages(messages);
      const latest=messages[messages.length-1]?.id;
      const read=dmReadPayload(thread.id,latest);
      if(read)await post(read).catch(()=>undefined);
      setThreads(list=>list?.map(entry=>entry.id===thread.id?{...entry,unreadCount:0}:entry)??list);
    }catch{setNotice('That conversation is temporarily unavailable.');}
    finally{setBusy(false);}
  }

  async function sendDm(event:FormEvent){
    event.preventDefault();
    if(!activeThread||busy)return;
    if(containsPrivatePaymentData(draft)){
      setNotice('Never share payment or card details in messages. Payment stays inside SoldKicks checkout.');
      return;
    }
    const payload=dmSendPayload(activeThread.id,draft);
    if(!payload){setNotice('Write a message under 1,000 characters.');return;}
    setBusy(true);setNotice('');
    try{
      await post(payload);
      setDraft('');
      const data=await request('/api/community?view=dm&threadId='+encodeURIComponent(activeThread.id));
      setThreadMessages(normalizeCommunityMessages(data));
    }catch(e){setNotice(e instanceof Error?e.message:'Could not send that message.');}
    finally{setBusy(false);}
  }

  async function blockThreadMember(){
    if(!activeThread||busy)return;
    const payload=dmBlockPayload(activeThread.other.id,true);
    if(!payload)return;
    setBusy(true);setNotice('');
    try{
      await post(payload);
      setThreads(list=>list?.map(entry=>entry.id===activeThread.id
        ?{...entry,blocked:true,unreadCount:0}:entry)??list);
      setNotice('@'+activeThread.other.username+' blocked. They can no longer message you.');
      setActiveThread(undefined);setThreadMessages([]);setDraft('');
    }catch{setNotice('Could not block that member. Please try again later.');}
    finally{setBusy(false);}
  }

  async function unpin(message:CommunityMessageRow){
    const payload=pinPayload(message.id,false);
    if(!payload||busy)return;
    setBusy(true);
    try{
      await post(payload);
      setPins(list=>list?.filter(entry=>entry.id!==message.id)??list);
    }catch{setNotice('Could not unpin that message.');}
    finally{setBusy(false);}
  }

  async function unmuteRoom(mutedRoom:CommunityRoomId){
    const payload=muteRoomPayload(mutedRoom,false);
    if(!payload||busy)return;
    setBusy(true);
    try{
      await post(payload);
      setMutes(list=>list?{...list,rooms:list.rooms.filter(entry=>entry!==mutedRoom)}:list);
    }catch{setNotice('Could not update your mutes.');}
    finally{setBusy(false);}
  }

  async function unmuteAuthor(authorId:string){
    const payload=muteAuthorPayload(authorId,false);
    if(!payload||busy)return;
    setBusy(true);
    try{
      await post(payload);
      setMutes(list=>list?{...list,authors:list.authors.filter(entry=>entry.id!==authorId)}:list);
    }catch{setNotice('Could not update your mutes.');}
    finally{setBusy(false);}
  }

  async function searchRoom(event:FormEvent){
    event.preventDefault();
    const path=roomSearchPath(room,searchQuery);
    if(!path){setNotice('Enter a search under 80 characters.');return;}
    setBusy(true);setNotice('');
    try{
      const data=await request(path);
      setSearchResults(normalizeCommunityMessages(data));
    }catch{setNotice('Room search is temporarily unavailable.');}
    finally{setBusy(false);}
  }

  const totalUnread=threads?dmUnreadTotal(threads):0;
  const threadUnread=activeThread?dmUnreadCount(threadMessages,null,viewerId):0;
  return <div className="min-w-0 space-y-3">
    {gates.directMessages&&<section aria-label="Direct messages" className="space-y-2 rounded-lg border border-zinc-700 bg-zinc-950/70 p-2">
      <h3 className="text-sm font-semibold text-sky-100">Direct messages{totalUnread>0?' · '+totalUnread+' unread':''}</h3>
      {threads===null&&<p className="muted text-sm">Loading conversations…</p>}
      {threads!==null&&!threads.length&&<p className="muted text-sm">No conversations yet.</p>}
      {threads?.map(thread=><div key={thread.id} className="flex min-w-0 flex-wrap items-center gap-2 border-b border-zinc-800 pb-2">
        <Link href={'/members/'+encodeURIComponent(thread.other.username)} className="inline-flex min-h-9 items-center break-all font-semibold text-sky-200 underline">@{thread.other.username}</Link>
        {thread.listingId&&<span className="muted text-xs">About a listing</span>}
        {thread.unreadCount>0&&!thread.blocked&&<span className="rounded border border-orange-300 px-1 text-xs text-orange-100" aria-label={thread.unreadCount+' unread messages'}>{thread.unreadCount} unread</span>}
        <span className="muted min-w-0 flex-1 truncate text-sm">{thread.lastBody}</span>
        {thread.blocked
          ?<span className="muted text-xs">Blocked</span>
          :<button type="button" className="min-h-11 px-2 text-xs" disabled={busy} onClick={()=>void openThread(thread)}>Open</button>}
      </div>)}
      {activeThread&&<div className="space-y-2">
        <p className="text-sm font-semibold">Conversation with @{activeThread.other.username}
          {threadUnread>0?' · '+threadUnread+' from them':''}
          <button type="button" className="ml-2 min-h-11 px-2 text-xs" onClick={()=>setActiveThread(undefined)}>Close</button>
          <button type="button" className="ml-1 min-h-11 px-2 text-xs" disabled={busy}
            onClick={()=>void blockThreadMember()}>Block @{activeThread.other.username}</button>
        </p>
        <div aria-label="Direct message thread" className="max-h-64 space-y-2 overflow-auto overscroll-contain rounded-lg border border-zinc-700 p-2">
          {!threadMessages.length&&<p className="muted text-sm">No messages yet. Say hello.</p>}
          {threadMessages.map(message=><article key={message.id} className="min-w-0 border-b border-zinc-800 pb-2">
            <p className="text-sm"><span className="font-semibold text-sky-200">@{message.author.username}</span>{' '}
              <span className="whitespace-pre-wrap break-words">{message.body}</span></p>
          </article>)}
        </div>
        <form onSubmit={sendDm} className="space-y-2">
          <label className="block">Message @{activeThread.other.username}
            <textarea className="w-full resize-y" rows={2} maxLength={1000} value={draft}
              onChange={event=>setDraft(event.currentTarget.value)}
              placeholder="Never share payment or contact details"/></label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="primary min-h-11" disabled={busy||!draft.trim()}>Send message</button>
            <span className="muted text-xs" aria-label={draft.length+' of 1000 characters'}>{draft.length}/1000</span>
          </div>
        </form>
      </div>}
    </section>}
    {gates.pins&&pins!==null&&pins.length>0&&<section aria-label="Pinned messages" className="space-y-1 rounded-lg border border-orange-800 bg-zinc-950/70 p-2">
      <h3 className="text-sm font-semibold text-orange-100">Pinned in {communityRoomLabel(room)}</h3>
      {pins.map(message=><p key={'server-pin-'+message.id} className="break-words text-sm">
        <span className="font-semibold">@{message.author.username}</span> {message.body||'Shared a listing or photo.'}
        <button type="button" className="ml-2 min-h-10 p-1 text-xs" disabled={busy} onClick={()=>void unpin(message)}>Unpin</button>
      </p>)}
    </section>}
    {gates.mute&&mutes!==null&&(mutes.rooms.length>0||mutes.authors.length>0)&&<section aria-label="Your mutes" className="space-y-1 rounded-lg border border-zinc-700 bg-zinc-950/70 p-2">
      <h3 className="text-sm font-semibold text-sky-100">Muted by you</h3>
      <p className="muted text-sm">
        {mutes.rooms.map(mutedRoom=><button key={'mute-room-'+mutedRoom} type="button" disabled={busy}
          className="min-h-10 p-1 text-xs underline" onClick={()=>void unmuteRoom(mutedRoom)}>
          Unmute {communityRoomLabel(mutedRoom)} alerts</button>)}
        {mutes.authors.map(author=><button key={'mute-author-'+author.id} type="button" disabled={busy}
          className="min-h-10 p-1 text-xs underline" onClick={()=>void unmuteAuthor(author.id)}>
          Unmute @{author.username}</button>)}
      </p>
    </section>}
    {gates.search&&<section aria-label="Room search" className="space-y-2">
      <form onSubmit={searchRoom} className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1">Search {communityRoomLabel(room)}
          <input className="w-full" value={searchQuery} maxLength={80}
            onChange={event=>setSearchQuery(event.currentTarget.value)}
            placeholder="Search this room"/></label>
        <button type="submit" className="min-h-11" disabled={busy||!searchQuery.trim()}>Search</button>
      </form>
      {searchResults!==null&&<div className="space-y-2 rounded-lg border border-zinc-700 bg-zinc-950/70 p-2">
        {!searchResults.length&&<p className="muted text-sm">No messages match your search.</p>}
        {searchResults.map(message=><p key={'search-'+message.id} className="break-words text-sm">
          <span className="font-semibold text-sky-200">@{message.author.username}</span> {message.body}
        </p>)}
      </div>}
    </section>}
    <p role="status" className="text-sm text-sky-100">{notice}</p>
  </div>;
}
