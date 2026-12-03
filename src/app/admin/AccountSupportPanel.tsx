export type AccountSupportEvent={
  kind:'password_reset_completed'|'failed_signin_threshold';
  count?:number|null;
};

type Props={
  events:readonly AccountSupportEvent[];
  inboxHref:string;
  eventsAvailable:boolean;
};

export default function AccountSupportPanel({events,inboxHref,eventsAvailable}:Props){
  const completed=events.filter(row=>row.kind==='password_reset_completed').length;
  const failed=events.reduce((sum,row)=>sum+(row.kind==='failed_signin_threshold'?(row.count??0):0),0);
  const count=new Intl.NumberFormat('en-US');
  return <section id="account-support" className="panel space-y-3" aria-labelledby="account-support-heading">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 id="account-support-heading">Account support</h2><p className="muted text-sm">support@soldkicks.com</p></div>
      <a href={inboxHref} target="_blank" rel="noopener noreferrer" className="button">Open support inbox</a>
    </div>
    {eventsAvailable?<dl className="flex flex-wrap gap-x-8 gap-y-2">
      <div><dt className="muted text-sm">Completed password resets</dt><dd className="text-xl font-semibold">{count.format(completed)}</dd></div>
      <div><dt className="muted text-sm">Failed attempts in flagged groups</dt><dd className="text-xl font-semibold">{count.format(failed)}</dd></div>
    </dl>:<p role="status" className="muted text-sm">Account support totals are temporarily unavailable.</p>}
    <p className="muted text-xs">Last 7 days, up to 100 support events. Groups are counted after three failed password attempts within 30 minutes. Routine sign-ins and sign-outs aren’t shown.</p>
  </section>;
}
