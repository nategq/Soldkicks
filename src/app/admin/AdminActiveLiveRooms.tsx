'use client';

import {useCallback,useId,useRef,useState} from 'react';
import Link from 'next/link';
import AccountModerationControls from './AccountModerationControls';
import {adminModeration,useModerationFeed,type ModerationAccount} from './admin-moderation-client';

type Room=ModerationAccount&{id:string;title:string;hostId:string;hostHandle:string|null;startedAt:string|null;status:string};
type Message=ModerationAccount&{id:string;authorId:string;authorHandle:string|null;body:string;createdAt:string|null};
type Page<T>={items:T[];next?:string|null};
type EndResult={ok:true;roomResults?:Array<{roomId:string;remoteState:'ended'|'pending'|'not_required';protectedOrders?:number}>};
type Ending={id:string;title:string;reason:string};
type EndNotice={title:string;message:string};
const roomRefreshMs=15_000;
const chatRefreshMs=6_000;
const commonReasons=['Harassment or abusive language','Spam, fraud or scams','Safety concern','Violates SoldKicks rules'] as const;
const roomReasons=[...commonReasons,'Test stream or host request'] as const;

function handle(value:string|null){
  return value?'@'+value.replace(/^@/,''):'Unknown user';
}

function directoryHref(userId:string){
  return '/admin?tab=users&directoryUser='+encodeURIComponent(userId)+'#users';
}

function Timestamp({value}:{value:string|null}){
  return value&&Number.isFinite(Date.parse(value))?<time dateTime={value}>{new Date(value).toLocaleString()}</time>:null;
}

function ReasonPicker({label,reasons,value,other,setValue,setOther,disabled=false}:{
  label:string;reasons:readonly string[];value:string;other:string;setValue:(value:string)=>void;setOther:(value:string)=>void;disabled?:boolean;
}){
  const id=useId();
  return <div className="min-w-0 space-y-1">
    <label className="block text-sm" htmlFor={id}>{label}</label>
    <select id={id} className="w-full min-w-0" disabled={disabled} value={value} onChange={event=>setValue(event.target.value)}>
      <option value="">Select a reason</option>
      {reasons.map(reason=><option key={reason}>{reason}</option>)}
      <option value="other">Other reason</option>
    </select>
    {value==='other'&&<label className="block text-sm">Describe the reason
      <input className="w-full min-w-0" maxLength={240} value={other} disabled={disabled} onChange={event=>setOther(event.target.value)}/>
    </label>}
  </div>;
}

export default function AdminActiveLiveRooms(){
  const [pages,setPages]=useState<string[]>([]);
  const [ended,setEnded]=useState<string[]>([]);
  const [notice,setNotice]=useState<EndNotice|null>(null);
  const [pending,setPending]=useState<Ending[]>([]);
  const [retryBusy,setRetryBusy]=useState<string|null>(null);
  const retryGate=useRef(false);
  const cursor=pages.at(-1)??null;

  function finish(room:Ending,result:EndResult){
    const state=result.roomResults?.find(item=>item.roomId===room.id)?.remoteState;
    setEnded(previous=>previous.includes(room.id)?previous:[...previous,room.id]);
    const confirmed=state==='ended'||state==='not_required';
    setPending(previous=>confirmed?previous.filter(item=>item.id!==room.id):[...previous.filter(item=>item.id!==room.id),room]);
    setNotice({
      title:room.title,
      message:state==='ended'?'Room ended on SoldKicks and broadcast shutdown confirmed.':
        state==='not_required'?'Room ended on SoldKicks. No active broadcast needed shutdown.':'Room closed on SoldKicks. Broadcast shutdown is not yet confirmed.',
    });
  }

  async function retry(room:Ending){
    if(retryGate.current) return;
    retryGate.current=true;
    setRetryBusy(room.id);
    try{
      finish(room,await adminModeration<EndResult>({action:'end_room',roomId:room.id,reason:room.reason}));
    }catch(error){setNotice({title:room.title,message:(error as Error).message});}
    finally{retryGate.current=false;setRetryBusy(null);}
  }

  return <section id="active-live-rooms" aria-label="Active Live Rooms Monitor" className="panel min-w-0 space-y-3">
    <div>
      <h2>Active Live Rooms Monitor</h2>
      <p className="muted text-sm">Open a room to review its chat, or select a reason and force it to end. Updates pause when this tab is hidden.</p>
    </div>
    {notice&&<div role="status" className="min-w-0 space-y-2 rounded-md border border-zinc-600 p-3">
      <p className="wrap-break-word"><strong>{notice.title}:</strong> {notice.message}</p>
    </div>}
    {!!pending.length&&<ul aria-label="Pending broadcast shutdowns" className="space-y-2">
      {pending.map(room=><li key={room.id} className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-amber-400/50 p-2">
        <p className="wrap-break-word text-sm"><strong>{room.title}:</strong> Broadcast shutdown pending</p>
        <button type="button" className="min-h-11" disabled={retryBusy!==null} onClick={()=>void retry(room)}>
          {retryBusy===room.id?'Checking shutdown…':'Retry broadcast shutdown'}
        </button>
      </li>)}
    </ul>}
    <RoomPage key={cursor??''} cursor={cursor} ended={ended} onEnded={finish}
      previous={pages.length?()=>setPages(previous=>previous.slice(0,-1)):null}
      next={value=>setPages(previous=>[...previous,value])}/>
  </section>;
}

function RoomPage({cursor,ended,onEnded,previous,next}:{
  cursor:string|null;ended:string[];onEnded:(room:Ending,result:EndResult)=>void;previous:(()=>void)|null;next:(cursor:string)=>void;
}){
  const [chat,setChat]=useState<string|null>(null);
  const load=useCallback((signal:AbortSignal)=>adminModeration<Page<Room>>({action:'rooms',...(cursor?{cursor}:{})},signal),[cursor]);
  const {data,error,refresh}=useModerationFeed(load,cursor?null:roomRefreshMs);
  const active=data?.items.filter(room=>!ended.includes(room.id));
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="min-h-11" onClick={refresh}>Refresh rooms</button>
      {!data&&!error&&<p role="status" className="text-sm">Loading rooms…</p>}
      {error&&<p role="status" className="wrap-break-word text-sm">{error}</p>}
    </div>
    {active?.length===0&&<p className="muted text-sm">{previous?'No active rooms on this page.':'No active live rooms.'}</p>}
    {!!active?.length&&<ul className="space-y-3">{active.map(room=><RoomCard key={room.id} room={room}
      chatOpen={chat===room.id} toggleChat={()=>setChat(previous=>previous===room.id?null:room.id)}
      onEnded={(ended,result)=>{onEnded(ended,result);refresh();}}/>)}</ul>}
    {(data?.next||previous)&&<nav aria-label="Live room pages" className="flex flex-wrap gap-2">
      {previous&&<button type="button" className="min-h-11" onClick={previous}>Previous rooms</button>}
      {data?.next&&<button type="button" className="min-h-11" onClick={()=>next(data.next!)}>Next rooms</button>}
    </nav>}
  </>;
}

function RoomCard({room,chatOpen,toggleChat,onEnded}:{
  room:Room;chatOpen:boolean;toggleChat:()=>void;onEnded:(room:Ending,result:EndResult)=>void;
}){
  const id=useId();
  const gate=useRef(false);
  const [reason,setReason]=useState('');
  const [other,setOther]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const chosenReason=(reason==='other'?other:reason).trim();
  const active=room.status==='live'||room.status==='active';
  const pending=room.status==='ending'||room.status==='pending';

  async function end(){
    if((!active&&!pending)||!chosenReason||gate.current) return;
    gate.current=true;setBusy(true);setError('');
    try{
      const result=await adminModeration<EndResult>({action:'end_room',roomId:room.id,reason:chosenReason});
      onEnded({id:room.id,title:room.title,reason:chosenReason},result);
    }catch(error){setError((error as Error).message);}
    finally{gate.current=false;setBusy(false);}
  }

  return <li className="min-w-0 space-y-3 rounded-xl border border-[#006BB6]/50 bg-zinc-950 p-3">
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 space-y-1">
        <h3 className="wrap-break-word">{room.title}</h3>
        <p className="muted wrap-break-word text-sm">Host: <Link className="underline" href={directoryHref(room.hostId)} prefetch={false}>{handle(room.hostHandle)}</Link> {room.startedAt&&<>· Started <Timestamp value={room.startedAt}/></>}</p>
        <p className="flex flex-wrap gap-x-2 text-sm">
          <strong className={active?'text-red-300':'text-sky-300'}>{active?'Live':pending?'Broadcast shutdown pending':room.status==='preparing'?'Preparing':'Closed'}</strong>
          {room.banned&&<span>Host banned</span>}{room.liveSuspended&&<span>Host live access suspended</span>}{room.muted&&<span>Host muted</span>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {active&&<Link className="button min-h-11" href={'/live/'+encodeURIComponent(room.id)} target="_blank" rel="noopener">Open room<span className="sr-only"> (new tab)</span></Link>}
        <button type="button" aria-expanded={chatOpen} aria-controls={id} className="min-h-11" onClick={toggleChat}>{chatOpen?'Close chat':'Review chat'}</button>
      </div>
    </div>
    {(active||pending)&&<div className="grid min-w-0 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
      <ReasonPicker label="Reason to end room" reasons={roomReasons} value={reason} other={other} setValue={setReason} setOther={setOther} disabled={busy}/>
      <button type="button" className="min-h-11 border-red-400/60" disabled={!chosenReason||busy} onClick={()=>void end()}>
        {busy?'Ending room…':pending?'Retry broadcast shutdown':'Force End'}
      </button>
    </div>}
    {error&&<p role="status" className="wrap-break-word text-sm">{error}</p>}
    <div id={id} hidden={!chatOpen}>{chatOpen&&<RoomChat roomId={room.id}/>}</div>
  </li>;
}

function RoomChat({roomId}:{roomId:string}){
  const [pages,setPages]=useState<string[]>([]);
  const [reason,setReason]=useState('');
  const [other,setOther]=useState('');
  const cursor=pages.at(-1)??null;
  return <section aria-label="Room chat review" className="min-w-0 space-y-2 border-t border-zinc-700 pt-3">
    <h4 className="font-semibold">Room chat</h4>
    <ReasonPicker label="Reason to delete or mute" reasons={commonReasons} value={reason} other={other} setValue={setReason} setOther={setOther}/>
    <ChatPage key={cursor??''} cursor={cursor} roomId={roomId} reason={(reason==='other'?other:reason).trim()}
      newer={pages.length?()=>setPages(previous=>previous.slice(0,-1)):null}
      older={value=>setPages(previous=>[...previous,value])}/>
  </section>;
}

function ChatPage({cursor,roomId,reason,newer,older}:{
  cursor:string|null;roomId:string;reason:string;newer:(()=>void)|null;older:(cursor:string)=>void;
}){
  const load=useCallback((signal:AbortSignal)=>adminModeration<Page<Message>>({action:'chat',roomId,...(cursor?{cursor}:{})},signal),[cursor,roomId]);
  const {data,error,refresh}=useModerationFeed(load,cursor?null:chatRefreshMs);
  const gate=useRef(false);
  const [busy,setBusy]=useState<string|null>(null);
  const [notice,setNotice]=useState('');
  const [deleted,setDeleted]=useState<string[]>([]);
  const [updated,setUpdated]=useState<Record<string,{status:ModerationAccount;snapshot:Page<Message>|null}>>({});
  const messages=data?.items.filter(message=>!deleted.includes(message.id));

  async function remove(id:string){
    if(!reason||gate.current) return;
    if(!/^[1-9]\d*$/.test(id)){setNotice('This message could not be identified.');return;}
    gate.current=true;setBusy(id);setNotice('');
    try{
      await adminModeration<{ok:true}>({action:'delete_chat',roomId,messageId:id,reason});
      setDeleted(previous=>[...previous,id]);setNotice('Chat message deleted.');refresh();
    }catch(error){setNotice((error as Error).message);}
    finally{gate.current=false;setBusy(null);}
  }

  return <>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={refresh} className="min-h-11">Refresh chat</button>
      {!data&&!error&&<p role="status" className="text-sm">Loading chat…</p>}
      {error&&<p role="status" className="wrap-break-word text-sm">{error}</p>}
      {notice&&<p role="status" className="wrap-break-word text-sm">{notice}</p>}
    </div>
    {messages?.length===0&&<p className="muted text-sm">No chat on this page.</p>}
    {!!messages?.length&&<ul className="divide-y divide-zinc-800">{messages.map(message=><li key={message.id} className="min-w-0 space-y-2 py-2">
      <p className="muted wrap-break-word text-sm"><Link className="font-semibold text-sky-200 underline" href={directoryHref(message.authorId)} prefetch={false}>{handle(message.authorHandle)}</Link> {message.createdAt&&<>· <Timestamp value={message.createdAt}/></>}</p>
      <p className="wrap-break-word whitespace-pre-wrap text-sm">{message.body}</p>
      <div className="flex flex-wrap items-start gap-2">
        <button type="button" className="min-h-11 px-2 text-sm" disabled={!reason||busy!==null} onClick={()=>void remove(message.id)}>
          {busy===message.id?'Deleting…':'Delete Chat'}
        </button>
        <AccountModerationControls {...(updated[message.authorId]?.snapshot===data?updated[message.authorId].status:message)} compact reason={reason} roomId={roomId}
          userId={message.authorId} username={message.authorHandle??''} onChanged={value=>{
            setUpdated(previous=>({...previous,[message.authorId]:{status:value,snapshot:data}}));refresh();
          }}/>
      </div>
    </li>)}</ul>}
    {(data?.next||newer)&&<nav aria-label="Chat pages" className="flex flex-wrap gap-2">
      {newer&&<button type="button" className="min-h-11" onClick={newer}>Newer messages</button>}
      {data?.next&&<button type="button" className="min-h-11" onClick={()=>older(data.next!)}>Older messages</button>}
    </nav>}
  </>;
}
