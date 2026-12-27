'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {send} from '@/lib/market';
import type {LivePaymentState} from '@/lib/live-auction-payment-policy';

const labels:Record<LivePaymentState,string>={
  processing:'Payment processing',
  paid:'Payment confirmed',
  declined:'Payment declined',
  needs_action:'Additional authentication required. No payment was confirmed.',
  canceled:'Payment canceled. No payment was confirmed.',
  restarted:'Auction restarted',
};

export function LiveBidSetup({roomId,onCancel}:{roomId?:string;onCancel:()=>void}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const f=new FormData(event.currentTarget);
    const val=(key:string)=>String(f.get(key)??'');
    setBusy(true);
    setError('');
    try{
      const data=await send('stripe/onboard',{action:'live_card',returnRoomId:roomId,consent:f.get('consent')==='on',
        shipping:{name:val('name'),address:{line1:val('line1'),line2:val('line2'),city:val('city'),
          state:val('state'),postal_code:val('postal'),country:'US'}}});
      window.location.assign(data.url);
    }catch(err){setError((err as Error).message);setBusy(false);}
  }
  return <form onSubmit={submit} className="w-full space-y-3 rounded-xl border border-zinc-700 p-3">
    <h4 className="font-bold">Get ready to bid</h4>
    <p className="muted text-sm">Save your U.S. shipping details here. You’ll enter your card securely on Stripe next.</p>
    <label>Full name<input required maxLength={120} name="name" autoComplete="shipping name"/></label>
    <label>Street address<input required maxLength={150} name="line1" autoComplete="shipping address-line1"/></label>
    <label>Apt or unit (optional)<input maxLength={100} name="line2" autoComplete="shipping address-line2"/></label>
    <label>City<input required maxLength={100} name="city" autoComplete="shipping address-level2"/></label>
    <div className="grid grid-cols-2 gap-2">
      <label>State (2 letters)<input required name="state" pattern="[A-Za-z]{2}" maxLength={2} autoComplete="shipping address-level1"/></label>
      <label>ZIP code<input required name="postal" pattern="[0-9]{5}(-[0-9]{4})?" autoComplete="shipping postal-code"/></label>
    </div>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="consent" required className="mt-1 size-4"/>
      I agree to save my card and shipping details for bidding. Bidding is free with no authorization hold; only the winning bidder is charged, automatically, for the winning bid.
    </label>
    {error&&<p role="alert" className="text-sm text-orange-400">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button className="primary" disabled={busy} type="submit">{busy?'Opening Stripe…':'Continue to secure card setup'}</button>
      <button type="button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

export default function LiveAuctionPayment({listingId,seller=false,onRestart}:{listingId:string;seller?:boolean;onRestart?:()=>void}){
  const [entry,setEntry]=useState<{state:LivePaymentState|null;orderId:string|null}|null>(null);
  const [result,setResult]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let live=true, running=false, lastAttempt=0, terminal=false;
    const ctrl=new AbortController();
    async function refresh(){
      if(!live||running||terminal)return;
      running=true;
      try{
        const response=await fetch('/api/live-auction-auto?listingId='+encodeURIComponent(listingId),{cache:'no-store',signal:ctrl.signal});
        if(!response.ok)return;
        const current=await response.json();
        if(!live)return;
        setEntry(current);
        terminal=current.state!==null&&current.state!=='processing';
        if(!terminal&&Date.now()-lastAttempt>28000){
          lastAttempt=Date.now();
          const next=await send('live-auction-auto',{listingId});
          if(live&&next.state)setEntry({...current,state:next.state});
        }
      }catch{/* The next refresh or worker reconciles this payment. */}
      finally{running=false;}
    }
    void refresh();
    const timer=window.setInterval(refresh,1800);
    return ()=>{live=false;ctrl.abort();clearInterval(timer);};
  },[listingId]);
  async function restart(){
    if(!entry?.orderId||busy)return;
    setBusy(true);
    setResult('');
    try{
      const data=await send('live-payment-recovery',{orderId:entry.orderId});
      setResult(data.restarted?'Auction restarted on a new 30-second timer.':'Sneaker returned to your live queue.');
      onRestart?.();
    }catch(err){setResult((err as Error).message);}
    finally{setBusy(false);}
  }
  const state=entry?.state;
  const failed=state==='declined'||state==='needs_action'||state==='canceled';
  const sellerLabel=state==='paid'?'Paid · Sold':state==='declined'?'Payment declined · Not sold':
    state==='needs_action'?'Additional authentication required · Not sold':state==='canceled'?'Payment canceled · Not sold':state==='restarted'?'Auction restarted':'Payment pending · Not sold yet — do not ship';
  const tone=state==='paid'?'border-emerald-500/60 text-emerald-300':failed?'border-orange-500/70 text-orange-300':'border-zinc-700';
  return <section className={'space-y-2 rounded-lg border p-3 '+tone} aria-label="Winning bid payment">
    <p role="status" aria-atomic="true" className={seller?'text-sm font-semibold':'text-sm'}>
      {seller?sellerLabel:state?labels[state]:'Checking the winning bid payment…'}
    </p>
    {seller&&entry?.orderId&&failed&&
      <button type="button" disabled={busy} onClick={()=>void restart()}>{busy?'Closing the unpaid attempt…':'Restart auction / relist'}</button>}
    {result&&<p role="status" className="text-sm">{result}</p>}
  </section>;
}
