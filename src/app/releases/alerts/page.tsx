import type {Metadata} from 'next';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import DropWatchFollowForm from '@/components/DropWatchFollowForm';
import {dropWatchViewer,loadDropWatchAlerts,loadDropWatchFollows,type DropWatchAlert} from '@/lib/dropwatch-alerts';

export const metadata:Metadata={title:'My Drop Alerts',robots:{index:false,follow:false}};

const dateOnly=new Intl.DateTimeFormat('en-US',{dateStyle:'full',timeZone:'UTC'});
const timed=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/New_York'});

function schedule(alert:DropWatchAlert){
  if(alert.status!=='confirmed')return 'Unconfirmed date: '+dateOnly.format(new Date(alert.release_date+'T00:00:00Z'));
  if(alert.release_at)return 'Confirmed: '+timed.format(new Date(alert.release_at))+' ET';
  return 'Confirmed date: '+dateOnly.format(new Date(alert.release_date+'T00:00:00Z'))+'; launch time not announced';
}

export default async function DropWatchAlertsPage(){
  const user=await dropWatchViewer();
  if(!user||user.is_anonymous)redirect('/login');
  const [{alerts,unavailable:alertsUnavailable},{follows,unavailable:followsUnavailable}]=await Promise.all([loadDropWatchAlerts(),loadDropWatchFollows()]);
  return <section className="mx-auto max-w-3xl space-y-5">
    <div className="space-y-2"><Link href="/releases" className="underline">Full Release Calendar</Link>
      <h1>My Drop Alerts</h1>
      <p className="muted">Follow a sneaker, a brand, or SoldKicks for all brands. Get in-app reminders within 24 hours of a confirmed launch time, and for recent schedule changes. These alerts appear here, not by text or email.</p>
    </div>
    <section className="panel space-y-3" aria-labelledby="release-alerts">
      <h2 id="release-alerts">Release alerts</h2>
      {alertsUnavailable?<p role="alert">Release alerts are temporarily unavailable.</p>:alerts.length?
        <ul className="divide-y divide-white/15">{alerts.map(alert=><li key={alert.id} className="space-y-1 py-3">
          <Link href={'/releases/'+alert.id} className="font-semibold underline">{alert.brand} {alert.model_name}</Link>
          <p>{[alert.changed?'Schedule changed':null,alert.due?'Drops within 24 hours':null].filter(Boolean).join(' · ')}</p>
          <p className="muted text-sm">{schedule(alert)}</p>
        </li>)}</ul>:<p>No confirmed launches in the next 24 hours or recent schedule changes for your follows.</p>}
    </section>
    <section className="panel space-y-3" aria-labelledby="release-follows">
      <h2 id="release-follows">Following</h2>
      {followsUnavailable?<p role="alert">Your follows are temporarily unavailable.</p>:follows.length?
        <ul className="divide-y divide-white/15">{follows.map(follow=>{
          const name=follow.kind==='site'?'SoldKicks (all brands)':follow.kind==='brand'?follow.target:follow.release?follow.release.brand+' '+follow.release.model_name:'Unavailable release';
          return <li key={follow.kind+follow.target} className="flex flex-wrap items-center justify-between gap-3 py-3">
            {follow.kind==='release'&&follow.release?<Link href={'/releases/'+follow.target} className="underline">{name}</Link>
              :<span className={follow.kind==='brand'?'capitalize':undefined}>{name}{follow.kind==='brand'?' (brand)':''}</span>}
            <DropWatchFollowForm kind={follow.kind} target={follow.target} name={name} following/>
          </li>;
        })}</ul>:<p>You’re not following anything yet. Choose a sneaker, brand, or SoldKicks on a drop page in the <Link href="/releases" className="underline">release calendar</Link>.</p>}
    </section>
  </section>;
}
