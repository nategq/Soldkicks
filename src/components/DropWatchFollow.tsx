import Image from 'next/image';
import Link from 'next/link';
import DropWatchFollowForm from './DropWatchFollowForm';
import {followTarget,loadDropWatchFollows,type FollowKind} from '@/lib/dropwatch-alerts';

export default async function DropWatchFollow({kind,target,name}:{kind:FollowKind;target:string;name?:string}){
  const key=followTarget(kind,target);
  if(!key)return null;
  const {signedIn,follows,unavailable}=await loadDropWatchFollows();
  if(!signedIn&&kind==='site')return <Link href="/login" className="button" aria-label="Follow SoldKicks (log in first)">
    <Image unoptimized src="/sold-kicks-mark.webp" width={28} height={14} alt="" className="mr-1.5 shrink-0 object-contain"/>
    Follow SoldKicks
  </Link>;
  if(!signedIn)return <Link href="/login" className="underline text-sm">Log in to {kind==='brand'?'follow '+target:'get drop alerts'}</Link>;
  if(unavailable)return <p className="text-sm muted">Drop alerts are temporarily unavailable.</p>;
  return <DropWatchFollowForm kind={kind} target={key} name={name??(kind==='site'?'SoldKicks':kind==='brand'?target:'Sneaker release')}
    following={follows.some(follow=>follow.kind===kind&&follow.target===key)}/>;
}
