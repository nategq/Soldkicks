import Link from 'next/link';

type Point={label:string;value:number;visitors?:number};
type MetricKey='users'|'sellers'|'today'|'week'|'month'|'paid'|'gross'|'fees'|'pending'|'failed'|'views'|'sessions'|'duration';
const windows=['7','30'] as const;
const panels=[['daily','Daily traffic'],['sources','Traffic sources'],['pages','Top pages']] as const;
const money=(n:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
const number=(n:number)=>new Intl.NumberFormat('en-US').format(n);

function isRecord(input:unknown):input is Record<string,unknown>{
  return !!input&&typeof input==='object'&&!Array.isArray(input);
}
function nonnegative(value:unknown):value is number {
  return typeof value==='number'&&Number.isFinite(value)&&value>=0;
}
function points(input:unknown):Point[]|null{
  if(!Array.isArray(input))return null;
  const result:Point[]=[];
  for(const raw of input){
    if(!isRecord(raw)||typeof raw.label!=='string'||!nonnegative(raw.value)||
      (raw.visitors!==undefined&&!nonnegative(raw.visitors)))return null;
    result.push({label:raw.label,value:raw.value,visitors:raw.visitors as number|undefined});
  }
  return result;
}
function href(traffic:string,days:string){
  return `/admin?tab=overview&traffic=${traffic}&days=${days}#owner-traffic`;
}
function TrafficBars({data,daily}:{data:Point[];daily:boolean}){
  const max=Math.max(1,...data.map(p=>p.value));
  return <ul className="space-y-2">{data.map(p=><li key={p.label}>
    <div className="flex min-w-0 flex-wrap justify-between gap-1"><span className="break-all">{p.label}</span>
    <span>{number(p.value)} views{daily&&p.visitors!==undefined&&` · ${number(p.visitors)} sessions that day`}</span></div>
    <div aria-hidden="true" className="h-2 rounded bg-zinc-700"><div className="h-full rounded bg-blue-400" style={{width:`${100*p.value/max}%`}}/></div>
  </li>)}</ul>;
}

export default function OwnerAnalytics({metrics,failed,traffic,days,now=new Date()}:{metrics:unknown;failed:boolean;traffic?:string;days?:string;now?:Date}) {
  if(failed||!isRecord(metrics))return <p role="alert" className="panel">Owner analytics data is temporarily unavailable.</p>;
  const range=windows.find(value=>value===days)??'30';
  const panel=panels.find(([id])=>id===traffic)?.[0]??'daily';
  const recentStart=new Date(now);
  recentStart.setUTCHours(0,0,0,0);
  recentStart.setUTCDate(recentStart.getUTCDate()-Number(range)+1);
  const start=recentStart.toISOString().slice(0,10), end=now.toISOString().slice(0,10);
  const raw=points(metrics[panel==='daily'?'trend':panel]);
  const periodPoints=raw===null?null:panel==='daily'?
    raw.filter(p=>/^\d{4}-\d{2}-\d{2}$/.test(p.label)&&p.label>=start&&p.label<=end).sort((a,b)=>a.label.localeCompare(b.label)):
    raw.sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label));
  const metric=(key:MetricKey,format=number)=>{
    const value=metrics[key];
    return nonnegative(value)?format(value):'Unavailable';
  };
  return <div className="space-y-3">
    <div className="grid gap-2 sm:grid-cols-3">
      <details className="panel"><summary>Observed traffic · {metric('views')} views</summary><dl>
        <div><dt>Page views (all recorded)</dt><dd>{metric('views')}</dd></div>
        <div><dt>Observed sessions (all recorded)</dt><dd>{metric('sessions')}</dd></div>
        <div><dt>Average observed session</dt><dd>{metrics.views===0?'No recorded traffic':metric('duration',n=>`${number(Math.round(n))} seconds`)}</dd></div>
      </dl><p className="text-sm text-zinc-400">Sessions aren’t unique people.</p></details>
      <details className="panel"><summary>Accounts · {metric('users')} registered</summary><dl>
        <div><dt>Verified seller profiles</dt><dd>{metric('sellers')}</dd></div>
        <div><dt>Registered today (UTC)</dt><dd>{metric('today')}</dd></div>
        <div><dt>Registered in the last 7 days</dt><dd>{metric('week')}</dd></div>
        <div><dt>Registered in the last 30 days</dt><dd>{metric('month')}</dd></div>
      </dl><Link href="/admin?tab=users#users">Open users and sellers</Link></details>
      <details className="panel"><summary>Recorded live order volume · {metric('gross',money)}</summary><dl>
        <div><dt>Recorded live platform fees</dt><dd>{metric('fees',money)}</dd></div>
        <div><dt>Paid or in fulfillment (all payment modes)</dt><dd>{metric('paid')}</dd></div>
        <div><dt>Pending (all payment modes)</dt><dd>{metric('pending')}</dd></div>
        <div><dt>Failed, expired or cancelled (all payment modes)</dt><dd>{metric('failed')}</dd></div>
      </dl><p className="text-sm text-zinc-400">Existing Orders workspace only; excludes the separate ordinary Buy Now ledger. Volume and fees are gross recorded amounts, not net earnings or cash payouts.</p>
      <Link href="/admin?tab=marketplace#transactions">Open order details</Link></details>
    </div>
    <section id="owner-traffic" className="panel scroll-mt-24" aria-labelledby="owner-traffic-heading">
      <h2 id="owner-traffic-heading">{panels.find(([id])=>id===panel)?.[1]}</h2>
      <nav className="my-2 flex flex-wrap gap-2" aria-label="Traffic breakdown">
      {panels.map(([id,label])=><Link key={id} className="button min-h-11" aria-current={id===panel?'page':undefined} href={href(id,range)} prefetch={false}>{label}</Link>)}
      </nav>
      {panel==='daily'?<>
        <nav className="my-2 flex flex-wrap gap-2" aria-label="Daily traffic time range">
        {windows.map(day=><Link key={day} className="button min-h-11" aria-current={day===range?'page':undefined} href={href(panel,day)} prefetch={false}>Last {day} UTC dates</Link>)}
        </nav>
        <p className="text-sm text-zinc-400">Recorded dates {start} through {end}, including the partial current UTC date. Daily sessions aren’t added across dates.</p>
      </>:<p className="text-sm text-zinc-400">All recorded dates{panel==='pages'?' · up to ten most-viewed paths':''}. The daily window does not affect this report.</p>}
      {periodPoints===null?<p role="alert">This traffic breakdown is temporarily unavailable.</p>:
        !periodPoints.length?<p role="status">No traffic observations for this {panel==='daily'?'window':'breakdown'}.</p>:
        <TrafficBars data={periodPoints} daily={panel==='daily'}/>}
    </section>
  </div>;
}
