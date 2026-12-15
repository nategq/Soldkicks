'use client';

import Link from 'next/link';
import {useEffect,useState} from 'react';
import {ordinaryOnboardRoute,ordinaryTermsVersion,ordinaryHostedOnboardingLink} from '@/lib/ordinary-buy-now-onboarding';

type SetupState='loading'|'not_started'|'requirements_pending'|'verified'|'unavailable';
type SetupResult={state?:SetupState;url?:string;error?:string};
export default function OrdinarySellerForm({returned,expired,onboardingOnly}:{returned:boolean;expired:boolean;onboardingOnly:boolean}){
  const [state,setState]=useState<SetupState>('loading');
  const [accepted,setAccepted]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void (async()=>{
      try{
        const response=await fetch(ordinaryOnboardRoute,{cache:'no-store',signal:controller.signal});
        const result:SetupResult=await response.json();
        if(response.ok&&result.state)setState(result.state);
        else {setState('unavailable');setMessage(result.error||'Seller setup is unavailable.');}
      }catch{
        if(!controller.signal.aborted){setState('unavailable');setMessage('Seller setup is unavailable.');}
      }
    })();
    return ()=>controller.abort();
  },[]);
  async function start(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!accepted||busy||state==='verified'||state==='loading'||state==='unavailable')return;
    setBusy(true);
    setMessage('');
    try{
      const response=await fetch(ordinaryOnboardRoute,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({termsVersion:ordinaryTermsVersion,country:'US'}),
      });
      const result:SetupResult=await response.json();
      if(!response.ok)throw new Error(result.error||'Seller enrollment is unavailable.');
      if(result.state==='verified'){setState('verified');return;}
      const next=result.url&&ordinaryHostedOnboardingLink(result.url);
      if(!next)throw new Error('Stripe did not return a valid onboarding link.');
      window.location.assign(next);
    }catch(error){setMessage(error instanceof Error?error.message:'Seller enrollment is unavailable.');}
    finally{setBusy(false);}
  }
  return <>
    <div aria-live="polite" className="space-y-2">
      {state==='loading'&&<p>Checking seller setup…</p>}
      {state==='verified'&&<p>Your Stripe seller setup is verified.</p>}
      {state==='requirements_pending'&&returned&&<p>Your Stripe setup is still pending. Continue below if Stripe needs more information.</p>}
      {state==='requirements_pending'&&expired&&<p>Your Stripe link expired. Continue below to request a new link.</p>}
    </div>
    {state==='verified'&&!onboardingOnly&&<Link className="button min-h-11" href="/sell/post?ordinary=1">Post Sneakers</Link>}
    {(state==='not_started'||state==='requirements_pending')&&<form className="space-y-4" onSubmit={start}>
      <label className="flex items-start gap-3">
        <input type="checkbox" checked={accepted} onChange={event=>setAccepted(event.target.checked)} required className="mt-1 h-5 w-5 shrink-0"/>
        <span>I’m eligible to sell in the United States and agree to the <Link className="underline" href="/seller-agreement" target="_blank" rel="noopener noreferrer">Seller Agreement (opens in a new tab)</Link>.</span>
      </label>
      <button type="submit" className="button min-h-11" disabled={!accepted||busy}>
        {busy?'Opening Stripe…':state==='not_started'?'Set up Stripe Express':'Continue Stripe setup'}
      </button>
    </form>}
    {message&&<p role="alert">{message}</p>}
  </>;
}
