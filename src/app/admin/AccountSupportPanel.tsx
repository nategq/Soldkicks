export type AccountSupportEvent={
  id:string;
  kind:'password_reset_completed'|'failed_signin_threshold';
  username?:string|null;
  maskedEmail?:string|null;
  occurredAt:string;
  count?:number|null;
};

type Props={
  events:readonly AccountSupportEvent[];
  mailboxVerified?:boolean;
  inboxHref?:string|null;
  eventsAvailable?:boolean;
};

const eventLabels={
  password_reset_completed:'Completed password reset',
  failed_signin_threshold:'Failed sign-in threshold',
} as const;

const timestamp=new Intl.DateTimeFormat('en-US',{
  dateStyle:'medium',timeStyle:'short',timeZone:'UTC',
});

function identity(event:AccountSupportEvent){
  if(event.username&&/^[\w.-]{1,64}$/.test(event.username)) return event.username;
  if(event.maskedEmail&&/^[\w.+-]?[\*•]{2,}@[a-z\d.-]+\.[a-z]{2,}$/i.test(event.maskedEmail)) return event.maskedEmail;
  return 'Account';
}

function verifiedMailboxUrl(verified:boolean,href?:string|null){
  if(!verified||!href)return null;
  try{
    const url=new URL(href);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  }catch{
    return null;
  }
}

export default function AccountSupportPanel({
  events,mailboxVerified=false,inboxHref,eventsAvailable=true,
}:Props){
  const mailbox=verifiedMailboxUrl(mailboxVerified,inboxHref);
  const recent=eventsAvailable?events
    .filter(e=>e.kind==='password_reset_completed'||e.kind==='failed_signin_threshold')
    .sort((a,b)=>Date.parse(b.occurredAt)-Date.parse(a.occurredAt)):[];
  const resets=recent.filter(e=>e.kind==='password_reset_completed').length;
  const thresholds=recent.length-resets;
  const chart=[{label:'Completed resets',value:resets,color:'bg-[#006BB6]'},
    {label:'Three-failure sign-in alerts',value:thresholds,color:'bg-[#F58426]'}];
  const max=Math.max(1,resets,thresholds);
  return <section id="account-support" className="panel space-y-4" aria-labelledby="account-support-heading">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 id="account-support-heading">Account support</h2>
        <p className="muted text-sm"><span className="break-all">support@soldkicks.com</span>
          {' · '}{mailboxVerified?'Mailbox verified':'Mailbox setup not verified'}
        </p>
      </div>
      {mailbox&&<a href={mailbox} target="_blank" rel="noopener noreferrer" className="button">Open support inbox</a>}
    </div>
    <p className="muted text-sm">Last 7 days, up to 100 alerts. A sign-in alert appears after three failed password attempts within 30 minutes. Routine sign-ins are not shown.</p>
    {!eventsAvailable?<p className="muted text-sm">Account support events are temporarily unavailable.</p>:<>
      <div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="Recent support event summary">
        {chart.map(({label,value,color})=><div key={label} className="min-w-0 space-y-1">
          <div className="flex items-baseline justify-between gap-2 text-sm"><span>{label}</span><strong>{value}</strong></div>
          <div aria-hidden="true" className="h-1.5 rounded-full bg-zinc-800">
            <div className={`h-full rounded-full ${color}`} style={{width:`${100*value/max}%`}}/>
          </div>
        </div>)}
      </div>
      {recent.length?<ul className="divide-y divide-zinc-800 border-t border-zinc-800 text-sm">
        {recent.map(event=>{
          const time=new Date(event.occurredAt);
          return <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2">
            <div className="min-w-0"><strong className="break-all">{identity(event)}</strong> <span className="muted">{eventLabels[event.kind]}</span>
              {event.kind==='failed_signin_threshold'&&typeof event.count==='number'&&event.count>=3&&
                <span className="muted"> · {event.count} attempts</span>}
            </div>
            {Number.isFinite(time.valueOf())&&<time className="muted whitespace-nowrap" dateTime={time.toISOString()}>
              {timestamp.format(time)} UTC
            </time>}
          </li>;
        })}
      </ul>:<p className="muted text-sm">No completed resets or failed sign-in thresholds recorded yet.</p>}
    </>}
  </section>;
}
