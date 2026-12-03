'use client';

import Image from 'next/image';
import {useActionState} from 'react';
import {setDropWatchFollow} from '@/app/releases/follow-action';
import type {FollowKind} from '@/lib/dropwatch-alerts';

export default function DropWatchFollowForm({kind,target,name,following}:{kind:FollowKind;target:string;name:string;following:boolean}){
  const [state,action,pending]=useActionState(setDropWatchFollow.bind(null,kind,target),{following,message:'',failed:false});
  const followName=kind==='site'?'SoldKicks':name;
  const label=state.following?'Unfollow '+(kind==='release'?'this drop':followName):kind==='release'?'Notify me':'Follow '+followName;
  return <form action={action} className="space-y-1">
    <input type="hidden" name="intent" value={state.following?'unfollow':'follow'}/>
    <button type="submit" className="button" aria-label={kind==='release'?label+': '+name:label} disabled={pending}>{kind==='site'&&<Image unoptimized src="/sold-kicks-mark.webp" width={28} height={14} alt="" className="mr-1.5 shrink-0 object-contain"/>}{pending?'Saving…':label}</button>
    {state.message&&<p className={state.failed?'text-sm text-orange-300':'text-sm muted'} role={state.failed?'alert':'status'}>{state.message}</p>}
  </form>;
}
