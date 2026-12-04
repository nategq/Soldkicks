'use client';

import {useCallback,useId,useRef,useState} from 'react';
import {adminModeration,useModerationFeed} from '@/app/admin/admin-moderation-client';

type EndResult={roomResults?:Array<{roomId:string;remoteState:'ended'|'pending'|'not_required'}>};
type Message={id:string;authorId:string;authorHandle:string|null;body:string;muted:boolean};
type Restriction='live'|'trade'|'account';
type Duration='1h'|'24h'|'7d'|'1mo'|'1yr'|'permanent'|'lift';
type Notice={text:string;error?:boolean};

const compact='min-h-11 shrink-0 px-3 text-sm';
const durations:Record<Duration,string>={
  '1h':'1 hour','24h':'24 hours','7d':'7 days','1mo':'1 month','1yr':'1 year',permanent:'Permanent',lift:'Lift restriction',
};
const restrictions:Record<Restriction,string>={live:'Live access',trade:'Marketplace trading',account:'Marketplace account'};

export default function AdminLiveRoomBar({roomId,hostId,hostHandle,adminId,live,pending,onRoomClosed}:{
  roomId:string;hostId:string;hostHandle:string|null;adminId:string;live:boolean;pending:boolean;
  onRoomClosed:()=>void;
}){
  const barId=useId();
  const gate=useRef(false);
  const [reason,setReason]=useState('');
  const [busy,setBusy]=useState<string|null>(null);
  const [notice,setNotice]=useState<Notice|null>(null);
  const [locallyPending,setLocallyPending]=useState(false);
  const [closedRemotely,setClosedRemotely]=useState(false);
  const [review,setReview]=useState(false);
  const [restrictionTarget,setRestrictionTarget]=useState<{id:string;name:string}|null>(null);
  const [restriction,setRestriction]=useState<Restriction>('live');
  const [duration,setDuration]=useState<Duration>('1h');
  const chosen=reason.trim();
  const ready=chosen.length>=3&&!/\p{Cc}/u.test(chosen)&&!busy;
  const pendingShutdown=!closedRemotely&&(pending||locallyPending);

  async function act(key:string,payload:Record<string,unknown>,success:string,after?:()=>void){
    if(!ready||gate.current)return;
    gate.current=true;setBusy(key);setNotice(null);
    try{
      await adminModeration({roomId,reason:chosen,...payload});
      after?.();
      setNotice({text:success});
    }catch(error){setNotice({text:(error as Error).message,error:true});}
    finally{gate.current=false;setBusy(null);}
  }

  async function forceEnd(){
    if(!ready||gate.current||(!live&&!pendingShutdown))return;
    if(!pendingShutdown&&!window.confirm('Force end this Live Room? This stops the broadcast and chat.'))return;
    gate.current=true;setBusy('end');setNotice(null);
    try{
      const result=await adminModeration<EndResult>({action:'end_room',roomId,reason:chosen});
      const outcome=result.roomResults?.find(room=>room.roomId===roomId)?.remoteState;
      if(!outcome)throw new Error('Room shutdown is not confirmed. Check the room and try again.');
      const waiting=outcome==='pending';
      setLocallyPending(waiting);
      if(!waiting)setClosedRemotely(true);
      setReview(false);setRestrictionTarget(null);
      onRoomClosed();
      setNotice({text:waiting?'Room closed on SoldKicks. Broadcast shutdown is still pending.':
        outcome==='ended'?'Room ended and broadcast shutdown confirmed.':'Room closed. No active broadcast needed shutdown.'});
    }catch(error){setNotice({text:(error as Error).message,error:true});}
    finally{gate.current=false;setBusy(null);}
  }

  function chooseRestriction(target:{id:string;name:string}){
    if(target.id===adminId||busy)return;
    setRestrictionTarget(previous=>previous?.id===target.id?null:target);
  }

  return <section aria-label="Live Room moderation" className="min-w-0 space-y-2 rounded-xl border border-sky-800 bg-zinc-950 p-3">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="rounded-md border border-orange-400/50 px-2 py-0.5 text-xs font-semibold text-orange-300">Admin</span>
      <h2 className="text-sm font-bold">Live Room moderation</h2>
    </div>
    {(live||pendingShutdown)&&<div className="grid min-w-0 gap-2">
      <label htmlFor={barId+'-reason'} className="grid min-w-0 gap-1 text-sm">Reason for the action
        <input id={barId+'-reason'} value={reason} onChange={event=>setReason(event.target.value)}
          disabled={busy!==null} maxLength={240} className="w-full min-w-0" placeholder="Required"/>
      </label>
      <div className="flex min-w-0 flex-wrap gap-2">
        {live&&!pendingShutdown&&<>
          <button type="button" className={compact} disabled={!ready} onClick={()=>void act('warn-host',
            {action:'warn_live',warningAudience:'host'},'Official warning posted for the host.')}>
            {busy==='warn-host'?'Sending…':'Warn Host'}
          </button>
          <button type="button" className={compact} disabled={!ready} onClick={()=>void act('warn-room',
            {action:'warn_live',warningAudience:'room'},'Official warning posted in this room. The reason stays private.')}>
            {busy==='warn-room'?'Sending…':'Warn Room'}
          </button>
          <button type="button" className={compact} aria-expanded={review} aria-controls={barId+'-chat'}
            disabled={busy!==null} onClick={()=>setReview(value=>!value)}>{review?'Hide chat review':'Moderate Chat'}</button>
          {hostId!==adminId&&<button type="button" className={compact} disabled={busy!==null}
            onClick={()=>chooseRestriction({id:hostId,name:hostHandle?'@'+hostHandle:'the host'})}>Restrict Host</button>}
        </>}
        <button type="button" className={compact+' border-red-500/60'} disabled={!ready} onClick={()=>void forceEnd()}>
          {busy==='end'?'Ending…':pendingShutdown?'Retry Broadcast Shutdown':'Force End'}
        </button>
      </div>
    </div>}
    {notice&&<p role={notice.error?'alert':'status'} className={'wrap-break-word text-sm '+(notice.error?'text-orange-300':'text-sky-200')}>{notice.text}</p>}
    {!notice&&!live&&pendingShutdown&&<p role="status" className="text-sm text-orange-300">Room closed on SoldKicks. Broadcast shutdown is still pending.</p>}
    <div id={barId+'-chat'} hidden={!review||!live}>
      {review&&live&&<ReviewChat roomId={roomId} adminId={adminId} disabled={!ready}
        run={act} chooseRestriction={chooseRestriction}/>}
    </div>
    {restrictionTarget&&live&&<section aria-label="User restriction" className="min-w-0 space-y-2 border-t border-zinc-700 pt-2">
      <h3 className="wrap-break-word text-sm font-semibold">Restrict {restrictionTarget.name}</h3>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <div className="grid min-w-0 gap-1 text-sm">
          <label htmlFor={barId+'-restriction'}>Restriction</label>
          <select id={barId+'-restriction'} className="w-full min-w-0" value={restriction} disabled={busy!==null}
            onChange={event=>setRestriction(event.target.value as Restriction)}>
            {Object.entries(restrictions).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        <div className="grid min-w-0 gap-1 text-sm">
          <label htmlFor={barId+'-duration'}>Duration</label>
          <select id={barId+'-duration'} className="w-full min-w-0" value={duration} disabled={busy!==null}
            onChange={event=>setDuration(event.target.value as Duration)}>
            {Object.entries(durations).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={compact} disabled={!ready} onClick={()=>{
          if(!window.confirm(duration==='lift'?'Lift this account restriction?':
            `Apply ${restrictions[restriction].toLowerCase()} restriction to ${restrictionTarget.name} for ${durations[duration].toLowerCase()}?`))return;
          void act('restriction',{action:'set_restriction',userId:restrictionTarget.id,restriction,duration},
            duration==='lift'?'Restriction lifted.':'Restriction applied.',()=>setRestrictionTarget(null));
        }}>{busy==='restriction'?'Saving…':duration==='lift'?'Lift Restriction':'Apply Restriction'}</button>
        <button type="button" className={compact} disabled={busy!==null} onClick={()=>setRestrictionTarget(null)}>Cancel</button>
      </div>
    </section>}
  </section>;
}

function ReviewChat({roomId,adminId,disabled,run,chooseRestriction}:{
  roomId:string;adminId:string;disabled:boolean;
  run:(key:string,payload:Record<string,unknown>,success:string,after?:()=>void)=>Promise<void>;
  chooseRestriction:(target:{id:string;name:string})=>void;
}){
  const [cursor,setCursor]=useState<string>();
  const [deleted,setDeleted]=useState<string[]>([]);
  const load=useCallback((signal:AbortSignal)=>adminModeration<{items:Message[];next?:string|null}>({
    action:'chat',roomId,...(cursor?{cursor}:{}),
  },signal),[roomId,cursor]);
  const {data,error,refresh}=useModerationFeed(load,cursor?null:7000);
  const messages=data?.items.filter(message=>!deleted.includes(message.id));
  return <section aria-label="Chat moderation" className="min-w-0 space-y-2 border-t border-zinc-700 pt-2">
    <h3 className="text-sm font-semibold">Chat moderation</h3>
    {!data&&!error&&<p role="status" className="muted text-sm">Loading chat…</p>}
    {error&&<p role="alert" className="wrap-break-word text-sm text-orange-300">{error}</p>}
    {messages?.length===0&&<p className="muted text-sm">No messages on this page.</p>}
    {!!messages?.length&&<ul className="max-h-64 min-w-0 divide-y divide-zinc-800 overflow-auto rounded-md border border-zinc-800">
      {messages.map(message=>{
        const name=message.authorHandle?'@'+message.authorHandle.replace(/^@/,''):'Viewer';
        return <li key={message.id} className="min-w-0 space-y-1 p-2">
          <p className="wrap-break-word whitespace-pre-wrap text-sm"><b className="text-sky-200">{name}</b> {message.body}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            <button type="button" className={compact} disabled={disabled||!/^[1-9]\d{0,18}$/.test(message.id)}
              onClick={()=>void run('delete-chat',{action:'delete_chat',messageId:message.id},'Chat message deleted.',()=>{
                setDeleted(previous=>[...previous,message.id]);refresh();
              })}>Delete Message</button>
            {message.authorId!==adminId&&<>
              <button type="button" className={compact} disabled={disabled} onClick={()=>void run('mute',
                {action:message.muted?'unmute_user':'mute_user',userId:message.authorId},
                message.muted?'User can chat in this room again.':'User muted in this room.',refresh)}>
                {message.muted?'Unmute in Room':'Mute in Room'}
              </button>
              <button type="button" className={compact} onClick={()=>chooseRestriction({id:message.authorId,name})}>Restrict User</button>
            </>}
          </div>
        </li>;
      })}
    </ul>}
    {(cursor||data?.next||error)&&<div className="flex min-w-0 flex-wrap gap-2 text-sm">
      {cursor&&<button type="button" className={compact} onClick={()=>setCursor(undefined)}>Latest Messages</button>}
      {data?.next&&<button type="button" className={compact} onClick={()=>setCursor(data.next??undefined)}>Older Messages</button>}
      {error&&<button type="button" className={compact} onClick={refresh}>Retry Chat</button>}
    </div>}
  </section>;
}
