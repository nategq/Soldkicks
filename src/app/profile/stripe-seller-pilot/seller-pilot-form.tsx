'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';
import StripeAuthenticatorHelp from '@/components/StripeAuthenticatorHelp';
import {sellerSetupSteps} from '@/lib/seller-entry.mjs';

const pilotApi='/api/stripe/direct-seller-pilot';
const taskLabels={
  website:'Business website',phone:'Customer support phone',
  bank:'Payout bank account',agreement:'Stripe service agreement',other:'Additional information requested by Stripe',
} as const;
type Task=keyof typeof taskLabels;
type Status='loading'|'approval_required'|'not_started'|'requirements_pending'|'verified'|'unavailable';
type Snapshot={state:Status;tasks:Task[];reviewing:boolean};
const unavailable:Snapshot={state:'unavailable',tasks:[],reviewing:false};
function statusValue(value:unknown):Status{
  return value==='approval_required'||value==='not_started'||value==='requirements_pending'||value==='verified'?value:'unavailable';
}
function safeHostedUrl(value:unknown){
  if(typeof value!=='string'||value.includes('\\'))return null;
  try{
    const url=new URL(value);
    return url.origin==='https://connect.stripe.com'&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}

async function fetchStatus(signal?:AbortSignal):Promise<Snapshot>{
  const result=await fetch(pilotApi,{method:'GET',credentials:'same-origin',cache:'no-store',signal});
  if(!result.ok)return unavailable;
  const body=await result.json();
  const tasks=Array.isArray(body.tasks)?body.tasks.filter((value:unknown):value is Task=>
    typeof value==='string'&&Object.hasOwn(taskLabels,value)):[];
  return {state:statusValue(body.state),tasks,reviewing:body.reviewing===true};
}

export default function SellerPilotForm({consentVersion,returnedFromStripe=false}:{consentVersion:string;returnedFromStripe?:boolean}){
  const [status,setStatus]=useState<Status>('loading');
  const [tasks,setTasks]=useState<Task[]>([]);
  const [reviewing,setReviewing]=useState(false);
  const [consented,setConsented]=useState(false);
  const [pending,setPending]=useState(false);
  const [refreshing,setRefreshing]=useState(false);
  const [error,setError]=useState('');
  const submitting=useRef(false);
  const activeRead=useRef<AbortController|null>(null);

  function apply(next:Snapshot){
    setStatus(next.state);setTasks(next.tasks);setReviewing(next.reviewing);
  }

  useEffect(()=>{
    let remaining=8;
    async function refreshAutomatically(){
      if(document.visibilityState!=='visible'||remaining<=0||submitting.current||activeRead.current)return;
      remaining--;
      const controller=new AbortController();
      activeRead.current=controller;
      try{
        const next=await fetchStatus(controller.signal);
        if(!controller.signal.aborted){
          if(next.state==='verified'||next.state==='not_started')remaining=0;
          if(next.state!=='unavailable'||remaining===7)apply(next);
        }
      }catch{if(!controller.signal.aborted&&remaining===7)apply(unavailable);}
      finally{if(activeRead.current===controller)activeRead.current=null;}
    }
    const interval=window.setInterval(()=>void refreshAutomatically(),25_000);
    const onReturn=()=>{
      if(document.visibilityState!=='visible')return;
      remaining=Math.max(remaining,2);
      void refreshAutomatically();
    };
    window.addEventListener('pageshow',onReturn);
    document.addEventListener('visibilitychange',onReturn);
    void refreshAutomatically();
    return ()=>{
      window.clearInterval(interval);
      window.removeEventListener('pageshow',onReturn);
      document.removeEventListener('visibilitychange',onReturn);
      activeRead.current?.abort();activeRead.current=null;
    };
  },[]);

  async function refreshStatus(){
    if(refreshing||submitting.current||activeRead.current)return;
    setRefreshing(true);setError('');
    const controller=new AbortController();
    activeRead.current=controller;
    try{
      const next=await fetchStatus(controller.signal);
      if(next.state==='unavailable')throw Error('Unavailable');
      if(!controller.signal.aborted)apply(next);
    }catch{if(!controller.signal.aborted)setError('Could not check Stripe verification. Try again.');}
    finally{if(activeRead.current===controller)activeRead.current=null;setRefreshing(false);}
  }

  const canContinue=status==='not_started'||(status==='requirements_pending'&&tasks.length>0);
  async function start(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!consented||submitting.current||refreshing||!canContinue)return;
    submitting.current=true;setPending(true);setError('');
    try{
      const res=await fetch(pilotApi,{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({consent:consentVersion,country:'US'})});
      if(!res.ok)throw Error('Onboarding unavailable');
      const body=await res.json();
      if(body.state==='approval_required'){apply({state:'approval_required',tasks:[],reviewing:false});return;}
      if(body.state==='verified'){apply({state:'verified',tasks:[],reviewing:false});return;}
      const url=body.state==='requirements_pending'?safeHostedUrl(body.url):null;
      if(!url)throw Error('Onboarding link not approved');
      window.location.assign(url);
    }catch{setError('Could not open Stripe. Your progress is saved. Please try again.');}
    finally{submitting.current=false;setPending(false);}
  }
  const steps=['Get started','Stripe verification','Approved'];
  const current=status==='verified'?2:status==='requirements_pending'?1:0;
  const statusText=status==='loading'?'Checking Stripe for your latest status…':
    status==='unavailable'?'We couldn’t check Stripe just now. Your progress hasn’t been reset.':
    status==='verified'?'Stripe approved your payments and payouts. No more verification is needed. SoldKicks checkout isn’t open yet.':
    status==='approval_required'?'This private seller profile is eligible for review. SoldKicks must approve setup before you can continue to Stripe. No Stripe account is linked to this profile.':
    status==='not_started'?'Stripe will securely confirm your business and payout details.':
    tasks.length?(reviewing?'Finish the items below. Stripe is reviewing some information already submitted.':'Finish the items Stripe still needs below.'):
    reviewing?'Stripe is reviewing your submission. There’s nothing to resubmit right now.':
    'No new tasks are listed. We’ll check for a Stripe status update.';
  return <section className="mx-auto max-w-xl space-y-4" aria-labelledby="seller-pilot-title">
    <Link href="/profile" className="button min-h-11">← Buyer Dashboard</Link>
    <div className="panel space-y-4">
      <header className="space-y-1">
        <p className="text-xs font-bold uppercase tracking-widest text-[#ffad69]">SoldKicks Seller Setup</p>
        <h1 id="seller-pilot-title">{status==='verified'?'Welcome, verified seller!':returnedFromStripe?'Thanks for coming back':'Welcome to Selling on SoldKicks'}</h1>
      </header>
      <ol className="grid grid-cols-3 gap-2 text-center text-xs" aria-label="Seller setup progress">
        {steps.map((step,i)=><li key={step} aria-current={i===current?'step':undefined}
          className={i<=current?'rounded-lg border border-[#006BB6] p-2 font-semibold':'rounded-lg border border-zinc-700 p-2 muted'}>{i+1}. {step}</li>)}
      </ol>
      <p role="status">{statusText}</p>
      {status==='requirements_pending'&&tasks.length>0&&<ul className="list-inside list-disc text-sm" aria-label="Outstanding Stripe requirements">
        {tasks.map(task=><li key={task}>{taskLabels[task]}</li>)}
      </ul>}
      {canContinue&&<form onSubmit={start} className="space-y-3">
        <StripeAuthenticatorHelp/>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={consented} onChange={event=>setConsented(event.target.checked)} required/>
          <span>I am authorized to onboard this U.S. seller and agree to continue to Stripe for verification and payout setup.</span>
        </label>
        <button type="submit" className="primary min-h-11 w-full sm:w-auto" disabled={!consented||pending||refreshing}>
          {pending?'Opening Stripe…':status==='requirements_pending'?'Finish in Stripe':'Start Seller Setup'}
        </button>
      </form>}
      {(status==='approval_required'||status==='requirements_pending'||status==='unavailable')&&<button type="button" className="button min-h-11"
        disabled={refreshing||pending} onClick={()=>void refreshStatus()}>
        {refreshing?'Checking…':'Check Verification Status'}
      </button>}
      <details className="rounded-lg border border-zinc-700 px-3 py-2 text-sm">
        <summary className="min-h-8 cursor-pointer font-semibold">How seller setup and payouts work</summary>
        <ol className="list-inside list-decimal space-y-1">{sellerSetupSteps.map(step=><li key={step}>{step}</li>)}</ol>
        <p className="mt-2">Enter personal details only on Stripe. This step does not turn on checkout or bidding.</p>
        <Link href="/seller-guide" className="inline-flex min-h-11 items-center underline">Seller Guide</Link>
      </details>
      {error&&<p role="alert">{error}</p>}
    </div>
  </section>;
}
