'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';

const pilotApi='/api/stripe/direct-seller-pilot';
type Status='loading'|'not_started'|'requirements_pending'|'verified'|'unavailable';
const messages:Record<Status,string>={
  loading:'Checking your onboarding status…',
  not_started:'Stripe onboarding has not started.',
  requirements_pending:'Stripe still needs information or is reviewing your submission.',
  verified:'Stripe verification is complete for this pilot account. This does not enable marketplace checkout.',
  unavailable:'Your onboarding status is temporarily unavailable. Refresh to try again.',
};
function statusValue(value:unknown):Status{
  return value==='not_started'||value==='requirements_pending'||value==='verified'?value:'unavailable';
}

// Check the API response again before leaving SoldKicks.
function safeHostedUrl(value:unknown){
  if(typeof value!=='string'||value.includes('\\'))return null;
  try{
    const url=new URL(value);
    return url.origin==='https://connect.stripe.com'&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}

export default function SellerPilotForm({consentVersion}:{consentVersion:string}){
  const [status,setStatus]=useState<Status>('loading');
  const [consented,setConsented]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const submitting=useRef(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function readStatus(){
      try{
        const res=await fetch(pilotApi,{credentials:'same-origin',cache:'no-store',signal:controller.signal});
        const state=res.ok?statusValue((await res.json()).state):'unavailable';
        if(!controller.signal.aborted)setStatus(state);
      }catch{if(!controller.signal.aborted)setStatus('unavailable');}
    }
    void readStatus();
    return ()=>controller.abort();
  },[]);
  async function start(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!consented||submitting.current||(status!=='not_started'&&status!=='requirements_pending'))return;
    submitting.current=true;setPending(true);setError('');
    try{
      const res=await fetch(pilotApi,{method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({consent:consentVersion,country:'US'})});
      if(!res.ok)throw Error('Onboarding unavailable');
      const body=await res.json();
      if(body.state==='verified'){setStatus('verified');return;}
      const url=body.state==='requirements_pending'?safeHostedUrl(body.url):null;
      if(!url)throw Error('Onboarding link not approved');
      window.location.assign(url);
    }catch{setError('Could not open Stripe onboarding. Please try again.');}
    finally{submitting.current=false;setPending(false);}
  }
  return <section className="space-y-4" aria-labelledby="seller-pilot-title">
    <Link href="/profile" className="button min-h-11">← Buyer Dashboard</Link>
    <div className="panel space-y-4">
      <h1 id="seller-pilot-title">Private seller onboarding</h1>
      <p role="status">{messages[status]}</p>
      {(status==='not_started'||status==='requirements_pending')&&<form onSubmit={start} className="space-y-4">
        <p>Stripe will ask for your identity, business, and payout information. Enter it only on Stripe. This step does not turn on checkout or bidding.</p>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={consented}
            onChange={event=>setConsented(event.target.checked)} required/>
          <span>I am authorized to onboard this U.S. seller, and I agree to continue to Stripe to submit its verification and payout information.</span>
        </label>
        <button type="submit" className="primary min-h-11" disabled={!consented||pending}>
          {pending?'Opening Stripe…':status==='requirements_pending'?'Resume with Stripe':'Continue to Stripe'}
        </button>
      </form>}
      {error&&<p role="alert">{error}</p>}
    </div>
  </section>;
}
