'use client';

import {useEffect,useState,type FormEvent} from 'react';

type Thread={id:string;username:string|null;updatedAt:string};
type Message={id:string;mine:boolean;body:string;sentAt:string};
type ThreadPage={accepting:boolean;threads:Thread[];hasMore:boolean};
type MessagePage={messages:Message[];hasMore:boolean};
type SavedInbox=ThreadPage&{offset:number};
type SavedThread=MessagePage&{id:string;offset:number};

const api='/api/listing-bid-inquiries';
class InquiryError extends Error{
  constructor(message:string,readonly status:number){super(message);}
}

async function result<T>(response:Response):Promise<T>{
  const value=await response.json();
  if(!response.ok) throw new InquiryError(value.error??'The inquiry could not load.',response.status);
  return value as T;
}

async function readPage<T>(listingId:string,threadId:string|null=null,offset=0,signal?:AbortSignal){
  const query=new URLSearchParams({listingId});
  if(threadId) query.set('threadId',threadId);
  if(offset) query.set('offset',String(offset));
  return result<T>(await fetch(api+'?'+query,{signal,cache:'no-store'}));
}

function problem(error:unknown){
  return error instanceof Error?error.message:'Could not load this inquiry. Try again.';
}

function unique<T extends {id:string}>(items:T[]){
  return [...new Map(items.map(item=>[item.id,item])).values()];
}

export default function ListingBidInquiries({listingId,mode}:{listingId:string;mode:'buyer'|'seller'}){
  const [open,setOpen]=useState(false);
  const [generation,refresh]=useState(0);
  const [inbox,setInbox]=useState<SavedInbox|null>(null);
  const [selected,setSelected]=useState<string|null>(null);
  const [thread,setThread]=useState<SavedThread|null>(null);
  const [body,setBody]=useState('');
  const [pending,setPending]=useState(false);
  const [note,setNote]=useState('');
  const seller=mode==='seller';

  useEffect(()=>{
    if(!open) return;
    const controller=new AbortController();
    void readPage<ThreadPage>(listingId,null,0,controller.signal).then(page=>{
      if(controller.signal.aborted) return;
      setInbox({...page,offset:page.threads.length});
      if(!seller) setSelected(page.threads[0]?.id??null);
    }).catch(error=>{if(!controller.signal.aborted) setNote(problem(error));});
    return ()=>controller.abort();
  },[open,generation,listingId,seller]);

  useEffect(()=>{
    if(!open||!selected) return;
    const controller=new AbortController();
    void readPage<MessagePage>(listingId,selected,0,controller.signal).then(page=>{
      if(!controller.signal.aborted) setThread({...page,id:selected,offset:page.messages.length});
    }).catch(error=>{if(!controller.signal.aborted) setNote(problem(error));});
    return ()=>controller.abort();
  },[open,generation,listingId,selected]);

  async function loadMoreThreads(){
    if(pending||!inbox?.hasMore) return;
    setPending(true);
    setNote('');
    try{
      const page=await readPage<ThreadPage>(listingId,null,inbox.offset);
      setInbox(current=>current?{
        ...page,threads:unique([...current.threads,...page.threads]),offset:current.offset+page.threads.length,
      }:current);
    }catch(error){setNote(problem(error));}
    finally{setPending(false);}
  }

  async function loadOlderMessages(){
    if(pending||!thread?.hasMore||thread.id!==selected) return;
    const id=thread.id;
    setPending(true);
    setNote('');
    try{
      const page=await readPage<MessagePage>(listingId,id,thread.offset);
      setThread(current=>current?.id===id?{
        ...page,id,messages:unique([...page.messages,...current.messages]),offset:current.offset+page.messages.length,
      }:current);
    }catch(error){setNote(problem(error));}
    finally{setPending(false);}
  }

  async function sendMessage(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(pending||!body.trim()||(seller&&!selected)||(!seller&&!inbox?.accepting)) return;
    setPending(true);
    setNote('');
    try{
      const sent=await result<{threadId:string}>(await fetch(api,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({listingId,threadId:selected??undefined,body}),
      }));
      setBody('');
      setSelected(sent.threadId);
      setNote('Message sent.');
      refresh(current=>current+1);
    }catch(error){
      if(!seller&&error instanceof InquiryError&&error.status===409){
        setInbox(current=>current?{...current,accepting:false}:current);
      }
      setNote(problem(error));
    }finally{setPending(false);}
  }

  const current=selected&&thread?.id===selected?thread:null;
  const canSend=seller?Boolean(current):Boolean(inbox?.accepting&&(!selected||current));
  return <details className="min-w-0 rounded-xl border border-[#006BB6]/50 bg-zinc-950 p-3"
    onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary className="min-h-8 cursor-pointer py-1 font-semibold">{seller?'Private listing inquiries':'Ask the seller privately'}</summary>
    {open&&<div className="space-y-3 pt-2">
      <p className="muted text-sm">{seller?'Only you and the buyer can see each conversation.':'Only you and the seller can see this conversation.'}</p>
      <button type="button" disabled={pending} onClick={()=>{setNote('');refresh(current=>current+1);}}>Refresh messages</button>
      {seller&&inbox&&<>
        {!inbox.threads.length&&<p className="muted text-sm">No questions for this listing yet.</p>}
        {inbox.threads.length>0&&<ul aria-label="Listing conversations" className="flex flex-wrap gap-2">
          {inbox.threads.map(ticket=><li key={ticket.id}>
            <button type="button" aria-pressed={selected===ticket.id} disabled={pending}
              onClick={()=>{if(selected!==ticket.id){setSelected(ticket.id);setBody('');setNote('');}}}>
              {ticket.username?'@'+ticket.username:'Buyer'}
            </button>
          </li>)}
        </ul>}
        {inbox.hasMore&&inbox.offset<10000&&<button type="button" onClick={()=>void loadMoreThreads()} disabled={pending}>More conversations</button>}
      </>}
      {!inbox&&!note&&<p className="muted text-sm" role="status">Loading inquiries…</p>}
      {!seller&&inbox&&!inbox.accepting&&<p className="muted text-sm">This listing is not accepting new questions.</p>}
      {selected&&!current&&!note&&<p className="muted text-sm" role="status">Loading conversation…</p>}
      {current&&<>
        {current.hasMore&&current.offset<10000&&<button type="button" onClick={()=>void loadOlderMessages()} disabled={pending}>Older messages</button>}
        <ol className="max-h-60 space-y-2 overflow-y-auto" aria-label="Private listing messages">
          {current.messages.map(message=><li key={message.id} className="rounded-lg border border-zinc-800 p-2 text-sm">
            <p className="muted text-xs"><strong>{message.mine?'You':seller?'Buyer':'Seller'}</strong> · <time dateTime={message.sentAt}>
              {new Date(message.sentAt).toLocaleString()}
            </time></p>
            <p className="wrap-break-word whitespace-pre-wrap">{message.body}</p>
          </li>)}
        </ol>
      </>}
      {canSend&&<form onSubmit={sendMessage} className="space-y-2">
        <label>{seller?'Reply privately':'Your question'}
          <textarea required maxLength={500} rows={2} value={body} onChange={event=>setBody(event.currentTarget.value)}/>
        </label>
        <button type="submit" className="primary" disabled={pending||!body.trim()}>{pending?'Working…':seller?'Send reply':'Send question'}</button>
      </form>}
      {note&&<p role="status" className="text-sm">{note}</p>}
    </div>}
  </details>;
}
