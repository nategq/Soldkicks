'use client';

import {useActionState} from 'react';
import {setDropWatchFollow} from '@/app/releases/follow-action';
import type {FollowKind} from '@/lib/dropwatch-alerts';

export default function DropWatchFollowForm({kind,target,name,following}:{kind:FollowKind;target:string;name:string;following:boolean}){
  const [state,action,pending]=useActionState(setDropWatchFollow.bind(null,kind,target),{following,message:'',failed:false});
  const label=state.following?'Unfollow '+(kind==='brand'?name:'this drop'):kind==='brand'?'Follow '+name:'Notify me';
  return <form action={action} className="space-y-1">
    <input type="hidden" name="intent" value={state.following?'unfollow':'follow'}/>
    <button type="submit" className="button" aria-label={kind==='release'?label+': '+name:label} disabled={pending}>{pending?'Saving…':label}</button>
    {state.message&&<p className={state.failed?'text-sm text-orange-300':'text-sm muted'} role={state.failed?'alert':'status'}>{state.message}</p>}
  </form>;
}
