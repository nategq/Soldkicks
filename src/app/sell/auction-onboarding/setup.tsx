'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import Link from 'next/link';

const endpoint='/api/stripe/open-seller-auctions';
const messages:Record<string,string>={
  not_started:'Start with Stripe to set up your seller account.',
  requirements_pending:'Stripe still needs your information. Continue to Stripe to resume.',
  stripe_ready:'Stripe setup is verified for this Sandbox. Paid auctions are still off.',
  existing_connection_review:'This seller already has a Stripe connection. Review that connection before starting another.',
  reconciliation_required:'Your last attempt needs review. Don’t create another Stripe account.',
  unavailable:'Seller setup is unavailable for this account or environment.',
};

export default function OpenSellerSetup({email,live,returned}:{email:string|null;live:boolean;returned:boolean}){
  const [state,setState]=useState('');
  const [consent,setConsent]=useState(false);
  const [busy,setBusy]=useState(false);
  const [sandboxVerified,setSandboxVerified]=useState(false);
  const sending=useRef(false);
  useEffect(()=>{
    const abort=new AbortController();
    // Live entry automatically refreshes provider eligibility for the signed-in
    // bound seller. GET remains read-only; returning from Stripe is not proof.
    void fetch(endpoint,{signal:abort.signal,cache:'no-store',credentials:'same-origin',redirect:'error',
      ...(live?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'verify'})}:{})})
      .then(r=>r.json()).then(x=>{if(!abort.signal.aborted)setState(x.state??'unavailable');})
      .catch(()=>{if(!abort.signal.aborted)setState('unavailable');});
    return ()=>abort.abort();
  },[live]);
  async function start(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!consent||sending.current)return;
    sending.current=true;setBusy(true);
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({country:'US',consent:'soldkicks_live_direct_marketplace_v1'})});
      const x=await r.json();
      if(r.ok&&typeof x.url==='string'){
        const url=new URL(x.url);
        if(url.origin==='https://connect.stripe.com'&&!url.username&&!url.password&&url.pathname.startsWith('/setup/')){
          window.location.assign(url.href);return;
        }
      }
      setState(x.state??'unavailable');
    }catch{setState('unavailable');}
    finally{sending.current=false;setBusy(false);}
  }
  async function checkStripe(){
    if(sending.current||(!live&&state!=='stripe_ready'))return;
    sending.current=true;setBusy(true);
    try{
      const r=await fetch(endpoint,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({action:live?'verify':'attest_test_fixture'})});
      const x=await r.json();
      if(!live)setSandboxVerified(r.ok&&x.state==='stripe_ready');
      setState(x.state??'unavailable');
    }catch{setState('unavailable');}
    finally{sending.current=false;setBusy(false);}
  }
  return <section className="panel mx-auto max-w-xl space-y-4">
    <h1>Become a SoldKicks Seller</h1>
    <p>SoldKicks supports fixed-price sneaker listings as well as live auctions. You do not need to host live auctions to be a seller. Selling features are subject to account eligibility and availability.</p>
        {live?<p>Use Stripe’s secure site for identity and banking details. Setup alone does not enable paid bidding, checkout, or payouts through SoldKicks.</p>:
      <p>Protected Sandbox only. Use Stripe test details, not legal documents or banking information. No real payments.</p>}
    {email&&<p className="wrap-break-word">Signed in and verified as <strong>{email}</strong></p>}
    {returned&&<p>Thanks for returning from Stripe. We’ll check what Stripe still needs, if anything.</p>}
    <p role="status">{state==='stripe_ready'&&live?'Stripe verified this seller account. Fixed-price selling and live auction availability are checked separately.':
      messages[state]??'Checking your Stripe setup…'}</p>
    {live&&state==='stripe_ready'&&<Link className="button min-h-11" href="/sell/studio">Open Seller Studio</Link>}
    {live&&['requirements_pending','stripe_ready','unavailable'].includes(state)&&
      <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void checkStripe()}>Check Stripe status</button>}
    {!live&&state==='stripe_ready'&&!sandboxVerified&&
      <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void checkStripe()}>Verify for Sandbox rehearsal</button>}
    {!live&&sandboxVerified&&<p role="status">Seller verified for this rehearsal. No real payments are enabled.</p>}
    {['not_started','requirements_pending','consent_required'].includes(state)&&<form onSubmit={start} className="space-y-3">
      <label className="flex items-start gap-2"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>
        <span>I confirm I’m setting up a US seller. If I’ve already connected another Stripe account to SoldKicks, I’ll recover that account instead.</span></label>
      <button type="submit" className="primary min-h-11" disabled={!consent||busy}>
        {busy?'Opening Stripe…':state==='requirements_pending'?'Resume setup on Stripe':'Start seller setup'}
      </button>
    </form>}
  </section>;
}
