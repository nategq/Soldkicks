'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';

const endpoint='/api/stripe/ordinary-seller-sandbox';
const consentType='soldkicks_ordinary_fixed_price_sandbox_v1';
type Status='not_started'|'requirements_pending'|'sandbox_verified'|'unavailable'|'review_needed'|'loading';
const copy:Record<Status,string>={
  loading:'Checking this account’s Sandbox setup…',
  not_started:'No test setup has been started for this account.',
  requirements_pending:'Stripe still needs test information. Resume setup to continue.',
  sandbox_verified:'Stripe verified this account in the Sandbox. This does not enable listing, checkout, auctions, or payouts.',
  unavailable:'We couldn’t check your setup. Confirm you’re using the approved Preview and the right SoldKicks account, then try again.',
  review_needed:'This setup needs review. Don’t create a second Stripe account.',
};
function stateOf(payload:unknown):Status {
  const state=payload&&typeof payload==='object'&&'state' in payload?payload.state:null;
  if(state==='not_started'||state==='requirements_pending'||state==='sandbox_verified')return state;
  if(state==='reconciliation_required'||state==='binding_unverified')return 'review_needed';
  return 'unavailable';
}
function stripeSetupUrl(value:unknown) {
  if(typeof value!=='string')return null;
  try{
    const url=new URL(value);
    return url.origin==='https://connect.stripe.com'&&url.pathname.startsWith('/setup/')&&!url.username&&!url.password&&!url.hash?url.href:null;
  }catch{return null;}
}

export default function OrdinarySellerSandboxSetup({returned}:{returned:boolean}){
  const [status,setStatus]=useState<Status>('loading');
  const [consent,setConsent]=useState(false);
  const [busy,setBusy]=useState(false);
  const [refresh,setRefresh]=useState(0);
  const sending=useRef(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function check(){
      try{
        const response=await fetch(endpoint+'/status',{signal:controller.signal,cache:'no-store',credentials:'same-origin',redirect:'error'});
        const state=stateOf(await response.json());
        if(!controller.signal.aborted)setStatus(response.ok||state==='review_needed'?state:'unavailable');
      }catch{if(!controller.signal.aborted)setStatus('unavailable');}
    }
    void check();
    return ()=>controller.abort();
  },[refresh]);

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!consent||sending.current||!['not_started','requirements_pending'].includes(status))return;
    sending.current=true;setBusy(true);
    let leaving=false;
    try{
      const response=await fetch(endpoint+'/start',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({consent:consentType,country:'US'})});
      const data=await response.json();
      const url=response.ok&&data?.state==='continue_on_stripe'?stripeSetupUrl(data.url):null;
      if(url){window.location.assign(url);leaving=true;return;}
      setStatus(stateOf(data)==='review_needed'?'review_needed':'unavailable');
    }catch{setStatus('unavailable');}
    finally{if(!leaving){sending.current=false;setBusy(false);}}
  }

  return <section className="panel mx-auto max-w-xl space-y-4" aria-labelledby="ordinary-sandbox-heading">
    <p className="font-semibold text-orange-300">Sandbox · No real payments</p>
    <h1 id="ordinary-sandbox-heading" className="!text-3xl">Fixed-price seller setup</h1>
    <p>Test setup for a US sneaker storefront. You don’t have to host live auctions. Enter Stripe test details only, never real identity documents or bank information.</p>
    {returned&&<p>Back from Stripe. Your status below comes from this Sandbox, not from the return link.</p>}
    <p role="status" className="muted">{copy[status]}</p>
    {['not_started','requirements_pending'].includes(status)&&<form className="space-y-3" onSubmit={submit}>
      <label className="flex items-start gap-2"><input className="!w-auto" type="checkbox" required checked={consent} onChange={event=>setConsent(event.target.checked)}/>
        <span>I’m setting up a US test storefront and will use Stripe test details only.</span></label>
      <button className="primary min-h-11" type="submit" disabled={busy||!consent}>
        {busy?'Opening Stripe…':status==='requirements_pending'?'Resume Stripe test setup':'Start Stripe test setup'}
      </button>
    </form>}
    {status==='unavailable'&&<button type="button" onClick={()=>{setStatus('loading');setRefresh(value=>value+1);}} className="min-h-11">Check setup again</button>}
    <div className="flex flex-wrap gap-2">
      <Link href="/profile?view=seller" className="button min-h-11">Back to Seller Account</Link>
      <Link href="/seller-tools" className="button min-h-11">Try Listing Check without publishing</Link>
    </div>
  </section>;
}
