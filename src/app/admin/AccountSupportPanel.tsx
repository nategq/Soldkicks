import Link from 'next/link';

export type AccountSupportEvent={
  id:string;
  kind:'password_reset_completed'|'failed_signin_threshold';
  occurred_at:string;
  username:string|null;
  attempts:number|null;
};

type Props={
  events:readonly AccountSupportEvent[];
  inboxHref:string;
  eventsAvailable:boolean;
  filter?:string;
};

const views=[
  ['all','All activity'],
  ['failed_signin_threshold','Sign-in alerts'],
  ['password_reset_completed','Completed resets'],
] as const;
const date=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
const base='/admin?tab=support';
const button='button inline-flex min-h-11 items-center justify-center';

export default function AccountSupportPanel({events,inboxHref,eventsAvailable,filter}:Props){
  const selected=views.find(([key])=>key===filter)?.[0]??'all';
  const known=events.filter(row=>row.kind==='failed_signin_threshold'||row.kind==='password_reset_completed');
  const visible=selected==='all'?known:known.filter(row=>row.kind===selected);
  return <section id="account-support" className="panel min-w-0 scroll-mt-24 space-y-4" aria-labelledby="account-support-heading">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 id="account-support-heading">Customer support</h2><p className="muted text-sm">support@soldkicks.com</p></div>
      <a href={inboxHref} target="_blank" rel="noopener noreferrer" className={button}>Open support inbox ↗</a>
    </header>
    <p className="muted text-sm">Customer messages and replies stay in the support mailbox. Use order lookup for shipment questions and the account activity below for sign-in issues.</p>
    <nav className="flex flex-wrap gap-2" aria-label="Support tools">
      <Link prefetch={false} className={button} href="/admin?tab=marketplace#transactions">Find an order</Link>
      <Link prefetch={false} className={button} href="/admin?tab=users#users">Find an account</Link>
      <Link prefetch={false} className={button} href="/admin?tab=moderation">Open moderation</Link>
    </nav>
    <div className="space-y-3">
      <h3 className="font-semibold">Account access activity</h3>
      <p className="muted text-xs">Last 7 days, up to 100 support events. Sign-in alerts are recorded after at least three failed password attempts within 30 minutes. A reset event means the reset completed.</p>
      {!eventsAvailable?<p role="alert">Account support activity is temporarily unavailable. The support mailbox and order lookup are still available.</p>:<>
        <nav className="flex flex-wrap gap-2" aria-label="Filter account support activity">
          {views.map(([key,label])=><Link prefetch={false} key={key} className={button} aria-current={selected===key?'page':undefined}
            href={base+(key==='all'?'':'&supportFilter='+key)+'#account-support'}>{label} ({key==='all'?known.length:known.filter(row=>row.kind===key).length})</Link>)}
        </nav>
        {!visible.length?<p role="status">No account support activity matches this filter.</p>:<ul className="divide-y divide-zinc-800">
          {visible.map(row=>{
            const failed=row.kind==='failed_signin_threshold';
            const when=new Date(row.occurred_at);
            return <li key={row.id} className="grid min-w-0 gap-1 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0">
                <p className="break-words font-semibold">{failed?'Repeated sign-in failures':'Password reset completed'}{row.username?' · @'+row.username:''}</p>
                {failed&&Number.isInteger(row.attempts)&&<p className="muted">{row.attempts} failed attempts in this group</p>}
              </div>
              {Number.isFinite(when.valueOf())&&<time dateTime={when.toISOString()} className="muted">{date.format(when)} UTC</time>}
            </li>;
          })}
        </ul>}
      </>}
    </div>
  </section>;
}
