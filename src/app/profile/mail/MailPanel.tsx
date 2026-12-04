'use client';

import Link from 'next/link';
import type {MailQuotaLimit} from '@/lib/soldkicks-mail-policy';
import {useEffect,useRef,useState,type FormEvent} from 'react';

type Message={id:string;direction:'inbound'|'outbound';sender:string;recipient:string;subject:string;body:string;created_at:string;status:string};
type Mailbox={address:string;forwardEnabled:boolean};
type MailState={verified:boolean;mailbox:Mailbox|null;messages:Message[];remaining:number;remainingLimit:MailQuotaLimit|null;suggestedHandle:string|null;nextCursor:string|null};
type Send={action:'send';to?:string;replyToId?:string;subject:string;body:string};
type Action={action:'claim';handle:string}|{action:'forward';enabled:boolean}|(Send&{requestId:string});

const emptyDraft={to:'',subject:'',body:''};

function MailRules(){
  return <details className="muted text-sm">
    <summary className="cursor-pointer">Privacy and sending rules</summary>
    <p className="mt-2">SoldKicks stores private message text, and Resend processes the email. Forwarding copies go only to your verified sign-in email. No attachments, bulk or unsolicited mail, or spoofing. Abuse can disable mail access.</p>
  </details>;
}

async function requestMail<T>(signal?:AbortSignal,action?:Action,before?:string):Promise<T>{
  const response=await fetch('/api/mail'+(before?'?before='+encodeURIComponent(before):''),{cache:'no-store',credentials:'same-origin',signal,...(action?{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action),
  }:{})});
  const data=await response.json().catch(()=>null);
  if(!response.ok || !data) {
    throw new Error(typeof data?.error==='string'?data.error:'SoldKicks Mail is temporarily unavailable.');
  }
  return data as T;
}

function statusLabel(status:string){
  return status==='sent'?'Sent':status==='queued'?'Pending':status==='failed'?'Not sent':null;
}

export default function MailPanel() {
  const [state,setState]=useState<MailState|null>(null);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const [editedHandle,setHandle]=useState<string|null>(null);
  const handle=editedHandle??state?.suggestedHandle??'';
  const [folder,setFolder]=useState<'inbound'|'outbound'>('inbound');
  const [openId,setOpenId]=useState<string|null>(null);
  const [compose,setCompose]=useState(false);
  const [reply,setReply]=useState<Message|null>(null);
  const [draft,setDraft]=useState(emptyDraft);
  const [attempt,setAttempt]=useState(0);
  const retry=useRef<{payload:string;id:string}|null>(null);
  const pending=useRef(false);
  const composer=useRef<HTMLFormElement>(null);

  useEffect(()=>{
    const controller=new AbortController();
    requestMail<MailState>(controller.signal).then(data=>{
      if(!controller.signal.aborted)setState(data);
    }).catch((reason:unknown)=>{
      if(!controller.signal.aborted)setError(reason instanceof Error?reason.message:'Unable to load your inbox.');
    });
    return ()=>controller.abort();
  },[attempt]);

  useEffect(()=>{
    if(compose) composer.current?.querySelector<HTMLElement>('[data-compose-focus]')?.focus();
  },[compose,reply]);

  function refresh() {
    setError('');
    setNotice('');
    setAttempt(attempt+1);
  }

  async function loadOlder() {
    if(pending.current||!state?.nextCursor)return;
    pending.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    try{
      const older=await requestMail<MailState>(undefined,undefined,state.nextCursor);
      setState(current=>current?{...older,messages:[
        ...current.messages,...older.messages.filter(message=>!current.messages.some(existing=>existing.id===message.id)),
      ]}:older);
    }catch(reason){
      setError(reason instanceof Error?reason.message:'Could not load older mail. Please try again.');
    }finally{
      pending.current=false;
      setBusy(false);
    }
  }

  async function save(action:Action,done:string,onSuccess?:()=>void){
    if(pending.current)return;
    pending.current=true;
    setBusy(true);
    setError('');
    setNotice('');
    try{
      await requestMail<unknown>(undefined,action);
      setNotice(done);
      onSuccess?.();
      try{setState(await requestMail<MailState>());}
      catch{setError('Saved, but the inbox could not refresh. Select Refresh to see the latest changes.');}
    }catch(reason){
      setError(reason instanceof Error?reason.message:'Could not complete that request. Please try again.');
      if(action.action==='send'){
        try{
          const fresh=await requestMail<MailState>();
          setState(current=>current?{...current,remaining:fresh.remaining,remainingLimit:fresh.remainingLimit}:fresh);
        }catch{/* Keep the original send error and retry ID. */}
      }
    }finally{
      pending.current=false;
      setBusy(false);
    }
  }

  function claim(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const requested=handle.trim().toLowerCase();
    if(!/^[a-z][a-z0-9]{2,23}$/.test(requested)){
      setError('Start with a letter and use 3–24 letters or numbers.');
      return;
    }
    void save({action:'claim',handle:requested},'Your SoldKicks email address is ready.');
  }

  function startCompose(message?:Message){
    setError('');
    setNotice('');
    setReply(message??null);
    setDraft(message?{to:message.sender,subject:/^re:/i.test(message.subject)?message.subject.slice(0,160):('Re: '+message.subject).slice(0,160),body:''}:emptyDraft);
    setCompose(true);
  }

  function send(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(pending.current)return;
    const action:Send={action:'send',...(reply?{replyToId:reply.id}:{to:draft.to.trim()}),subject:draft.subject.trim(),body:draft.body.trim()};
    if(!action.subject||!action.body){setError('Add a subject and a message.');return;}
    const payload=JSON.stringify(action);
    if(retry.current?.payload!==payload)retry.current={payload,id:crypto.randomUUID()};
    void save({...action,requestId:retry.current.id},'Message sent.',()=>{
      retry.current=null;
      setCompose(false);
      setReply(null);
      setDraft(emptyDraft);
      setFolder('outbound');
      setOpenId(null);
    });
  }

  const feedback=<>
    {notice&&<p role="status" className="text-sm">{notice}</p>}
    {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
  </>;

  if(!state)return <section className="panel space-y-3">
    {feedback}
    {error?<div className="flex flex-wrap gap-2"><button type="button" onClick={refresh}>Try again</button><Link className="button" href="/login">Sign in</Link></div>
      :<p role="status">Loading your inbox…</p>}
  </section>;

  if(!state.verified)return <section className="panel space-y-3">
    <h2>Verify your email first</h2><p>Confirm your sign-in email to claim and use a SoldKicks address.</p>
    <button type="button" onClick={refresh}>Refresh verification</button>
    {feedback}
  </section>;

  if(!state.mailbox)return <section className="panel space-y-3">
    <h2>Claim your SoldKicks email</h2>
    <p>{state.suggestedHandle?'We’ve filled in your profile username. Use it or choose another available address.':<>Choose an available handle, or <Link className="underline" href="/profile?view=settings">set your profile username first</Link> if you want them to match.</>} You can claim one address, and it can’t be changed here.</p>
    <form onSubmit={claim} className="grid max-w-md gap-3">
      <label>Choose a handle
        <input autoCapitalize="none" autoComplete="off" spellCheck={false} minLength={3} maxLength={24}
          value={handle} onChange={event=>setHandle(event.target.value.toLowerCase())} placeholder="john79" aria-describedby="handle-help" required/>
      </label>
      <p className="muted break-all text-sm" id="handle-help">{handle?handle+'@soldkicks.com':'3–24 letters or numbers, starting with a letter.'}</p>
      <button type="submit" className="primary justify-self-start" disabled={busy}>{busy?'Claiming…':'Claim address'}</button>
    </form>
    <MailRules/>
    {feedback}
  </section>;

  const messages=state.messages.filter(message=>message.direction===folder);
  const shared=state.remainingLimit==='shared'||state.remainingLimit==='both';
  const lowQuota=state.remaining===1
    ?(shared?'Only one send is left in today’s shared SoldKicks Mail allowance.':'You have one send left today.')
    :state.remaining===0
      ?(shared?'Today’s shared SoldKicks Mail allowance is used up.':'You’ve used all your sends for today.')
      :null;
  return <div className="space-y-4">
    <section className="panel space-y-3" aria-label="Mailbox settings">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="break-all">{state.mailbox.address}</h2>
          <p className="muted text-sm">{state.remaining} {state.remaining===1?'send':'sends'} available today. Sending and forwarding share a site-wide limit.</p>
        </div>
        <button type="button" onClick={refresh} disabled={busy}>Refresh</button>
      </div>
      <div role="status" aria-live="polite" aria-atomic="true">
        {lowQuota&&<p className="rounded border border-amber-400/50 px-3 py-2 text-sm text-amber-200">{lowQuota} Limits reset at midnight UTC.</p>}
      </div>
      <label className="flex items-center gap-2">
        <input className="w-auto" type="checkbox" checked={state.mailbox.forwardEnabled} disabled={busy}
          onChange={event=>void save({action:'forward',enabled:event.target.checked},event.target.checked?'Forwarding turned on.':'Forwarding turned off.')}/>
        Copy incoming mail to my verified sign-in email
      </label>
      <p className="muted text-sm">Messages stay in your dashboard inbox even if the forwarding limit is reached.</p>
      <MailRules/>
      {!compose&&feedback}
    </section>
    {compose?<form ref={composer} className="panel grid gap-3" onSubmit={send}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>{reply?'Reply':'New message'}</h2>
        <button type="button" onClick={()=>setCompose(false)} disabled={busy}>Close composer</button>
      </div>
      <label>To
        {reply?<span className="break-all font-normal">{reply.sender}</span>:<input data-compose-focus="" type="email" name="to" required autoComplete="off" maxLength={254} value={draft.to} onChange={event=>setDraft({...draft,to:event.target.value})}/>}
      </label>
      <label>Subject<input name="subject" required maxLength={160} value={draft.subject} onChange={event=>setDraft({...draft,subject:event.target.value})}/></label>
      <label>Message<textarea data-compose-focus={reply?'':undefined} name="body" rows={7} required maxLength={4000} value={draft.body} onChange={event=>setDraft({...draft,body:event.target.value})}/></label>
      <p className="muted text-sm">Plain text only, one recipient. No bulk or marketing email.</p>
      <button type="submit" className="primary justify-self-start" disabled={busy}>{busy?'Sending…':'Send message'}</button>
      {feedback}
    </form>:null}
    <section className="panel space-y-4" aria-label="Messages">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2" aria-label="Mail folders" role="group">
          <button type="button" className={folder==='inbound'?'primary':undefined} aria-pressed={folder==='inbound'} onClick={()=>{setFolder('inbound');setOpenId(null);}}>Inbox</button>
          <button type="button" className={folder==='outbound'?'primary':undefined} aria-pressed={folder==='outbound'} onClick={()=>{setFolder('outbound');setOpenId(null);}}>Sent</button>
        </div>
        {!compose&&<button type="button" className="primary" onClick={()=>startCompose()} disabled={busy||state.remaining<=0}>New message</button>}
      </div>
      {!messages.length?<p className="muted">{folder==='inbound'?'No incoming messages yet.':'No outgoing messages yet.'}</p>:<ul className="divide-y divide-zinc-700">
        {messages.map(message=>{
          const opened=openId===message.id;
          const status=statusLabel(message.status);
          return <li key={message.id} className="py-2">
            <button type="button" className="w-full min-w-0 flex-col items-start text-left" onClick={()=>setOpenId(opened?null:message.id)}
              aria-expanded={opened} aria-controls={'mail-'+message.id}>
              <span className="max-w-full break-words font-semibold">{message.subject||'(No subject)'}</span>
              <span className="muted max-w-full break-all text-xs">{folder==='inbound'?'From: '+message.sender:'To: '+message.recipient}
                {status?' · '+status:''} · {new Date(message.created_at).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short'})}</span>
            </button>
            <div hidden={!opened} id={'mail-'+message.id} className="space-y-3 p-3">
              <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.body||'(No text content)'}</p>
              {folder==='inbound'&&<button type="button" disabled={busy||state.remaining<=0} onClick={()=>startCompose(message)}>Reply</button>}
            </div>
          </li>;
        })}
      </ul>}
      {state.nextCursor&&<button type="button" onClick={()=>void loadOlder()} disabled={busy}>Load older mail</button>}
    </section>
  </div>;
}
