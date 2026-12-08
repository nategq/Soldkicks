'use client';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {readRehearsalChat,readRehearsalChatMessage,rehearsalChatEndpoint,rehearsalMediaRequest} from '@/lib/soldkicks-auction-rehearsal-media.mjs';

type Message=NonNullable<ReturnType<typeof readRehearsalChat>>[number];
export default function AuctionRehearsalChat(){
  const [messages,setMessages]=useState<Message[]|null>(null);
  const [refresh,setRefresh]=useState(0);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const sending=useRef(false);
  useEffect(()=>{
    const control=new AbortController();
    let checking=false,pollActive=true;
    async function read(){
      if(checking||!pollActive)return;
      checking=true;
      try{
        const r=await fetch(rehearsalChatEndpoint+'?roomId='+encodeURIComponent(rehearsalMediaRequest.roomId),
          {cache:'no-store',credentials:'same-origin',redirect:'error',signal:control.signal});
        const next=r.ok?readRehearsalChat(await r.json()):null;
        if(pollActive)setMessages(next);
      }catch{if(pollActive)setMessages(null);}
      finally{checking=false;}
    }
    void read();
    const interval=setInterval(()=>void read(),2500);
    return()=>{pollActive=false;control.abort();clearInterval(interval);};
  },[refresh]);
  async function send(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const node=e.currentTarget;
    const body=String(new FormData(node).get('message')??'').trim();
    if(!messages||sending.current||!body||body.length>300)return;
    sending.current=true;setBusy(true);setNotice('');
    try{
      const r=await fetch(rehearsalChatEndpoint,{method:'POST',credentials:'same-origin',redirect:'error',
        cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({...rehearsalMediaRequest,text:body})});
      if(!r.ok||!readRehearsalChatMessage((await r.json())?.message))throw Error('Private chat unavailable');
      node.reset();setRefresh(n=>n+1);
    }catch{setNotice('Message not confirmed. Check the chat before retrying.');}
    finally{sending.current=false;setBusy(false);}
  }
  return <section className="panel min-w-0 space-y-2" aria-label="Private test chat">
    <h2>Test chat</h2>
    {!messages?<p role="status">Private test chat is not connected yet.</p>:<>
      <ul className="max-h-52 space-y-1 overflow-y-auto wrap-break-word" aria-live="polite">
        {messages.map(m=><li key={m.id}><strong className={m.role==='host'?'text-orange-300':'text-sky-300'}>
          {m.role==='host'?'Host':m.role==='buyer-1'?'Test buyer 1':'Test buyer 2'}:</strong> {m.text}</li>)}
      </ul>
      <form onSubmit={send} className="flex flex-wrap gap-2">
        <input className="min-h-11 min-w-0 flex-1 basis-40" name="message" aria-label="Test chat message" required maxLength={300}/>
        <button className="primary min-h-11" type="submit" disabled={busy}>Send test message</button>
      </form>
    </>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
