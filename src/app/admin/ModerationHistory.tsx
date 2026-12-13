import Link from 'next/link';
import {admin} from '@/lib/server';

const auditTargets={
  member:{column:'target_user_id',label:'Account'},
  room:{column:'room_id',label:'Live room'},
  listing:{column:'listing_id',label:'Listing'},
} as const;
type Target=keyof typeof auditTargets;
const targets=Object.keys(auditTargets) as Target[];
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type AuditQuery={target:Target;id?:string};

function auditHref({target,id}:AuditQuery){
  const params=new URLSearchParams({tab:'moderation',auditTarget:target});
  if(id)params.set('auditId',id);
  return '/admin?'+params.toString()+'#moderation-history';
}

export default async function ModerationHistory({rawTarget,rawId}:{rawTarget?:unknown;rawId?:unknown}){
  const target=targets.find(key=>key===rawTarget);
  const id=target&&typeof rawId==='string'&&uuid.test(rawId)?rawId.toLowerCase():undefined;
  const invalid=(rawTarget!==undefined&&!target)||(rawId!==undefined&&!id);
  let query=admin().from('marketplace_moderation_actions')
    .select('id,action,reason,listing_id,room_id,target_user_id,created_at');
  if(target){
    const {column}=auditTargets[target];
    query=id?query.eq(column,id):query.not(column,'is',null);
  }
  const {data,error}=await query.order('created_at',{ascending:false}).order('id',{ascending:false}).limit(30);
  return <section id="moderation-history" className="panel scroll-mt-24 space-y-3" aria-labelledby="moderation-history-title">
    <h2 id="moderation-history-title">Marketplace moderation history</h2>
    <nav aria-label="Moderation history filters" className="flex flex-wrap gap-2">
      <Link className="button min-h-11" href="/admin?tab=moderation#moderation-history" aria-current={!target?'page':undefined}>All</Link>
      {targets.map(key=><Link key={key} className="button min-h-11" href={auditHref({target:key})}
        aria-current={target===key&&!id?'page':undefined}>{auditTargets[key].label}</Link>)}
    </nav>
    {invalid&&<p role="status" className="text-sm">Invalid audit filter ignored.</p>}
    {target&&id&&<p className="break-all text-sm">{auditTargets[target].label}: {id} · <Link className="underline" href={auditHref({target})}>Clear ID filter</Link></p>}
    <p className="muted text-sm">Shows the latest 30 matching marketplace actions. Items may appear under more than one category. Community chat is reviewed separately.</p>
    {error||!data?<p role="alert">Moderation history is temporarily unavailable.</p>:!data.length?
      <p role="status">No moderation actions match this view.</p>:
      <ul className="divide-y divide-zinc-800">{data.map(row=><li key={row.id} className="min-w-0 space-y-1 py-2 text-sm">
        <p className="font-semibold">{String(row.action).replaceAll('_',' ')} · <time dateTime={row.created_at}>{new Date(row.created_at).toISOString().slice(0,16).replace('T',' ')} UTC</time></p>
        <p className="break-words">{row.reason}</p>
        <ul className="flex flex-wrap gap-2">{targets.map(key=>{
          const value=row[auditTargets[key].column];
          return typeof value==='string'&&uuid.test(value)?<li key={key}><Link className="inline-flex min-h-11 items-center break-all underline"
            href={auditHref({target:key,id:value})}>{auditTargets[key].label} {value}</Link></li>:null;
        })}</ul>
      </li>)}</ul>}
  </section>;
}
