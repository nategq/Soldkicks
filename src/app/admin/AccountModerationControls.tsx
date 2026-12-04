'use client';

import {useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {adminModeration,type AccountAction,type ModerationAccount} from './admin-moderation-client';

type Change={action:AccountAction;field:keyof ModerationAccount;value:boolean;label:string;notice:string};

export type AccountModerationControlsProps=ModerationAccount&{
  userId:string;
  username:string;
  roomId?:string;
  onChanged?:(data:ModerationAccount)=>void;
  compact?:boolean;
  reason?:string;
};

export function AccountModerationControls({userId,username,banned,muted,liveSuspended,roomId,onChanged,compact=false,reason}:AccountModerationControlsProps){
  const router=useRouter();
  const liveChange=useRef<HTMLButtonElement>(null);
  const confirmButton=useRef<HTMLButtonElement>(null);
  const gate=useRef(false);
  const [ownReason,setOwnReason]=useState('');
  const [changed,setChanged]=useState<ModerationAccount|null>(null);
  const [pending,setPending]=useState<Change|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const current=changed??{banned,muted,liveSuspended};
  const actionReason=(reason??ownReason).trim();
  const display=username?'@'+username.replace(/^@/,''):'this account';
  const mute:Change=current.muted
    ?{action:'unmute_user',field:'muted',value:false,label:'Unmute user',notice:'User unmuted in this room.'}
    :{action:'mute_user',field:'muted',value:true,label:'Mute user',notice:'User muted in this room.'};
  const options:Change[]=[
    ...(roomId?[mute]:[]),
    ...(!compact?[
      current.liveSuspended
        ?{action:'restore_live',field:'liveSuspended',value:false,label:'Restore live access',notice:'Live access restored.'}
        :{action:'suspend_live',field:'liveSuspended',value:true,label:'Suspend live access',notice:'Live access suspended.'},
      current.banned
        ?{action:'unban_user',field:'banned',value:false,label:'Unban account',notice:'Account unbanned.'}
        :{action:'ban_user',field:'banned',value:true,label:'Ban account',notice:'Account banned.'},
    ] as Change[]:[]),
  ];

  function cancel(){
    if(gate.current) return;
    setPending(null);
    requestAnimationFrame(()=>liveChange.current?.focus({preventScroll:true}));
  }

  async function apply(change:Change){
    if(!actionReason||gate.current) return;
    gate.current=true;
    setBusy(true);setNotice('');
    try{
      await adminModeration<{ok:true}>({action:change.action,userId,reason:actionReason,...(roomId?{roomId}:{})});
      const next={...current,[change.field]:change.value};
      if(onChanged) onChanged(next);
      else{setChanged(next);router.refresh();}
      setPending(null);
      setNotice(change.notice);
      if(reason===undefined) setOwnReason('');
    }catch(error){setNotice((error as Error).message);}
    finally{gate.current=false;setBusy(false);}
  }

  function choose(change:Change){
    if(change.action!=='ban_user'){void apply(change);return;}
    setNotice('');
    setPending(change);
    requestAnimationFrame(()=>confirmButton.current?.focus({preventScroll:true}));
  }

  return <div className={'min-w-0 space-y-2'+(compact?'':' rounded-lg border border-zinc-700 p-3')} onKeyDown={event=>{
    if(event.key==='Escape'&&pending&&!gate.current){event.preventDefault();event.stopPropagation();cancel();}
  }}>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {current.banned&&<span className="font-semibold text-red-300">Account banned</span>}
      {current.muted&&<span className="font-semibold text-amber-200">Muted</span>}
      {current.liveSuspended&&<span className="font-semibold text-amber-200">Live suspended</span>}
      {!compact&&!current.banned&&!current.muted&&!current.liveSuspended&&<span className="muted">No current restrictions</span>}
    </div>
    {reason===undefined&&<label className="block min-w-0 text-sm">Moderation reason
      <input className="w-full" value={ownReason} maxLength={240} disabled={busy||Boolean(pending)}
        onChange={event=>setOwnReason(event.target.value)} placeholder="Required for an action"/>
    </label>}
    <div className="flex flex-wrap items-center gap-1.5">
      {options.map(change=><button key={change.action} type="button" className="min-h-11 px-2 text-sm"
        ref={change.action==='ban_user'?liveChange:undefined}
        disabled={busy||!actionReason||Boolean(pending)} onClick={()=>choose(change)}>
        {change.label}
      </button>)}
    </div>
    {pending&&<div className="space-y-2 rounded-md border border-red-400/50 p-2">
      <p className="wrap-break-word font-semibold">Ban {display}?</p>
      <p className="text-sm">Confirm to restrict this account. Your moderation reason will be recorded.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" ref={confirmButton} className="min-h-11" disabled={busy} onClick={cancel}>Cancel</button>
        <button type="button" className="min-h-11 border-red-400/60" disabled={busy} onClick={()=>void apply(pending)}>Confirm ban</button>
      </div>
    </div>}
    {notice&&<p className="wrap-break-word text-sm" role="status">{notice}</p>}
  </div>;
}

export default AccountModerationControls;
