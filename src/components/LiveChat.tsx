'use client';
import {useEffect,useEffectEvent,useState,type FormEvent} from 'react';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import type {Room} from '@/lib/market';

type Message={id:number;author_id:string;body:string;author:{username:string}|null};

export default function LiveChat({room,userId}:{room:Room;userId:string|null}){
  const [hostId,setHostId]=useState<string|null>(null);
  useEffect(()=>{let active=true;void browserDb().from('live_streams').select('seller_id').eq('id',room.id).single().then(({data})=>{if(active)setHostId(data?.seller_id??null);});return ()=>{active=false;};},[room.id]);
  const [messages,setMessages]=useState<Message[]>([]);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [refreshVersion,setRefreshVersion]=useState(0);
  const onRefresh=useEffectEvent(()=>setRefreshVersion(version=>version+1));
  const onDeleted=useEffectEvent((id:unknown)=>{
    if(id==null)return;
    setMessages(current=>current.filter(message=>String(message.id)!==String(id)));
  });
  useEffect(()=>{
    const client=browserDb();
    const channel=client.channel('live-chat-'+room.id)
      .on('postgres_changes',{event:'INSERT',schema:'public',table:'live_chat',filter:'stream_id=eq.'+room.id},()=>onRefresh())
      .on('postgres_changes',{event:'DELETE',schema:'public',table:'live_chat'},payload=>onDeleted(payload.old.id))
      .subscribe(status=>{if(status==='SUBSCRIBED')onRefresh();});
    const poll=setInterval(()=>onRefresh(),10000);
    return ()=>{clearInterval(poll);void client.removeChannel(channel);};
  },[room.id]);
  useEffect(()=>{
    let active=true;
    void browserDb().from('live_chat').select('id,author_id,body,author:marketplace_profiles(username)')
      .eq('stream_id',room.id).order('id',{ascending:false}).limit(50).then(({data})=>{
        if(active&&data)setMessages((data as unknown as Message[]).reverse());
      });
    return ()=>{active=false;};
  },[room.id,refreshVersion]);
  async function chat(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    const body=String(new FormData(form).get('body')).trim();
    if(!userId||!body||room.status!=='live')return;
    setBusy(true);
    try{
      const {error}=await browserDb().from('live_chat').insert({stream_id:room.id,author_id:userId,body});
      if(error)throw error;
      form.reset();
      setRefreshVersion(version=>version+1);
      setNote('');
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  return <div className="min-w-0 space-y-3">
    <h2>Live Chat</h2>
    <ul className="max-h-64 space-y-2 overflow-auto break-words" aria-live="polite">{messages.map(m=><li key={m.id}><b className={m.author_id===hostId?'text-emerald-400':'text-sky-400'}>@{m.author?.username&&!/^kicks_[a-f0-9]{24,}$/i.test(m.author.username)?m.author.username:'Sole'+m.author_id.replaceAll('-','').slice(0,8)} <span className="text-xs">{m.author_id===hostId?'HOST':'VIEWER'}</span></b> <span className="text-white">{m.body}</span></li>)}</ul>
    {room.status==='live'&&(userId?<form onSubmit={chat} className="flex flex-wrap gap-2"><input className="min-w-0 flex-1 basis-40" aria-label="Chat message" maxLength={300} name="body" required/><button disabled={busy}>Send</button></form>:<Link href="/login" className="underline">Log in to chat</Link>)}
    {room.status==='ended'&&<p role="status">Chat is closed. This stream has ended.</p>}
    {note&&<p role="status">{note}</p>}
  </div>;
}
