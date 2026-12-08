'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {dollars} from '@/lib/market';

const api='/api/sandbox/auction-winner-charge';
type Snapshot={roomId:string;roundId:string;listingId:string;seller:boolean;serverNow:string;startsAt:string|null;endsAt:string|null;
 state:'preparing'|'open'|'closed'|'canceled'|'charging'|'paid'|'failed';
 topCents:number|null;nextCents:number;active:boolean;restarted:boolean;readyToBid?:boolean};

export default function SandboxWinnerAuction({roomId,ordersEnabled=false}:{roomId:string;ordersEnabled?:boolean}){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [now,setNow]=useState<number|null>(null);
  const [error,setError]=useState('');
  const [amount,setAmount]=useState('');
  const [agreed,setAgreed]=useState(false);
  const [cardNotice,setCardNotice]=useState<'idle'|'checking'|'unverified'|'canceled'>('idle');
  const [busy,setBusy]=useState(false);
  const pending=useRef<{round:string;amount:number;bidId:string}|null>(null);
  const offset=useRef(0);
  const actionBusy=useRef(false);
  const call=useRef<{current:(verify?:boolean)=>Promise<void>}|null>(null);
  useEffect(()=>{
    let active=true,inFlight=false,queuedVerification=false;
    const returned=new URLSearchParams(window.location.search).get('auctionCard');
    let announceCancel=returned==='canceled';
    const refresh=async(verify=false)=>{
      if(!active)return;
      if(inFlight){if(verify)queuedVerification=true;return;}
      inFlight=true;
      if(verify)setCardNotice('checking');
      try {
        const r=await fetch(api+'?roomId='+encodeURIComponent(roomId)+(verify?'&verifyCard=1':''),{cache:'no-store'});
        if(!active)return;
        if(r.status===404)setSnapshot(null);
        if(!r.ok){if(verify)setCardNotice('unverified');return;}
        const data:Snapshot=await r.json();
        if(!active||data.roomId!==roomId){if(active&&verify)setCardNotice('unverified');return;}
        offset.current=Date.parse(data.serverNow)-Date.now();
        setSnapshot(data);setNow(Date.now()+offset.current);
        if(verify)setCardNotice(data.readyToBid===true?'idle':'unverified');
        else if(announceCancel){announceCancel=false;setCardNotice('canceled');}
      }catch{if(active&&verify)setCardNotice('unverified');}
      finally{
        inFlight=false;
        if(active&&queuedVerification){queuedVerification=false;void refresh(true);}
      }
    };
    call.current={current:refresh};
    void refresh(returned==='complete');
    const poll=window.setInterval(()=>void refresh(),1500);
    const clock=window.setInterval(()=>setNow(Date.now()+offset.current),250);
    return ()=>{active=false;clearInterval(poll);clearInterval(clock);call.current=null;};
  },[roomId]);

  const endsAt=snapshot?.endsAt??null;
  const remaining=now!==null&&endsAt?Math.max(0,Math.ceil((Date.parse(endsAt)-now)/1000)):null;
  const round=snapshot?.roundId;
  const state=snapshot?.state;
  const active=snapshot?.active;
  const due=active&&remaining===0&&(state==='open'||state==='charging');
  useEffect(()=>{
    if(!round||!due)return;
    let ended=false,settling=false;
    const nudge=async()=>{
      if(ended||settling)return;
      settling=true;
      try{
        await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({type:'room_tick',roomId,roundId:round})});
        if(!ended)await call.current?.current();
      }catch{/* Next retry uses the same fenced server settlement. */}
      finally{settling=false;}
    };
    void nudge();
    const retry=setInterval(()=>void nudge(),4500);
    return ()=>{ended=true;clearInterval(retry);};
  },[round,roomId,due]);
  const open=!!snapshot?.active&&state==='open'&&remaining!==null&&remaining>0&&now!==null&&snapshot.startsAt!==null&&now>=Date.parse(snapshot.startsAt);
  const buyerReady=snapshot?.readyToBid===true;
  const canBid=open&&(buyerReady||snapshot?.readyToBid===undefined);
  const canSetUp=!snapshot?.seller&&(state==='preparing'||open);
  const label=remaining===null?'–:––':Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0');

  async function action(body:Record<string,unknown>){
    if(actionBusy.current)return;
    actionBusy.current=true;setBusy(true);setError('');
    try{
      const r=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const out=await r.json();
      if(body.type==='setup'&&r.ok&&typeof out.url==='string'){
        const target=new URL(out.url);
        if(target.origin!=='https://checkout.stripe.com'||target.username||target.password){
          setError('Sandbox Stripe setup returned an unexpected link. No card was saved here.');
          return;
        }
        window.location.assign(target.href);return;
      }
      if(r.ok&&out.state==='accepted'){pending.current=null;setAmount('');}
      else if(out.state==='card_setup_required')setError('Save your card before bidding.');
      else if(out.state==='shipping_required')setError(typeof out.error==='string'?out.error:'Set up your auction card and confirm the Sandbox shipping address first.');
      else if(out.state==='card_check_declined')setError('The $10 card check was declined. No bid was placed.');
      else if(out.state==='reconcile')setError('Checking with Stripe. Retry the same amount to check your bid.');
      else if(body.type==='setup')setError(typeof out.error==='string'?out.error:'Could not open Stripe test-card setup. Try again from this room.');
      else if(!r.ok)setError(typeof out.error==='string'?out.error:'This action is unavailable. Check the current auction and try again.');
      await call.current?.current();
    }catch{setError(body.type==='setup'
      ?'Stripe test-card setup was interrupted. Try again from this room.'
      :'The response was interrupted. Retry the same amount to check your bid.');}
    finally{actionBusy.current=false;setBusy(false);}
  }
  function bid(e:FormEvent){
    e.preventDefault();
    if(!snapshot||!canBid)return;
    const cents=amount===''?snapshot.nextCents:Math.round(Number(amount)*100);
    if(!Number.isSafeInteger(cents)||cents<snapshot.nextCents||cents>1000000){
      setError('Enter at least '+dollars(snapshot.nextCents)+' and no more than $10,000.');return;
    }
    const old=pending.current;
    const bidId=old?.round===snapshot.roundId&&old.amount===cents?old.bidId:crypto.randomUUID();
    pending.current={round:snapshot.roundId,amount:cents,bidId};
    void action({type:'bid',roundId:snapshot.roundId,bidId,amountCents:cents,...(ordersEnabled?{roomId}:{})});
  }

  if(!snapshot||!snapshot.active)return null;
  return <section className="rounded-2xl border border-sky-800 bg-zinc-950 p-3 text-sm space-y-2" aria-label="Sandbox auction">
    <h2 className="text-base font-bold text-sky-200">Sandbox live auction</h2>
    {state==='open'&&<p><span aria-label="Time remaining" className="font-bold tabular-nums">{label}</span>
      {snapshot.topCents!==null?' · High bid '+dollars(snapshot.topCents):' · Opening bid '+dollars(snapshot.nextCents)}</p>}
    <p role="status">
      {state==='preparing'&&'The host is preparing the auction. Bidding opens when the host starts the countdown.'}
      {snapshot.restarted&&state==='open'&&'The previous payment failed. A new round is open. '}
      {due&&'Confirming payment. The winner is not final yet.'}
      {state==='paid'&&'Payment confirmed. The auction is complete.'}
      {state==='canceled'&&'Auction canceled. No winner was charged.'}
      {state==='closed'&&'Auction ended without a paid winner.'}
      {state==='failed'&&'Payment failed. No order was confirmed.'}
    </p>
    {canSetUp&&buyerReady&&<p role="status" className="font-semibold text-emerald-300">Ready to bid</p>}
    {canSetUp&&!buyerReady&&<section className="grid gap-2" aria-label="Prepare your test card">
      <h3 className="font-semibold text-sky-300">Prepare your test card</h3>
      {cardNotice==='checking'&&<p role="status">Checking your test card with Stripe. Bidding stays locked until verification completes.</p>}
      {cardNotice==='unverified'&&<p role="alert">We couldn’t verify your test card yet. If you finished in Stripe, check the status again. Otherwise, complete setup in Stripe.</p>}
      {cardNotice==='canceled'&&<p role="status">Stripe test-card setup was canceled. Continue below if you’re ready to try again.</p>}
      <p>Use a Stripe test card only. Setup does not place a bid or start the clock. Your first bid tests a $10 authorization and releases it; raises do not repeat that check. Only the final winning bid can be charged in the Sandbox.</p>
      <form noValidate className="grid min-w-0 gap-2" onSubmit={event=>{
        event.preventDefault();
        if(busy)return;
        setError('');
        const element=event.currentTarget;
        const form=new FormData(element);
        if(ordersEnabled){
          const issues=[['name','Enter a test recipient name.'],['line1','Enter a fictional street address.'],
            ['city','Enter a test city.'],['state','Enter a two-letter US state, like NY.'],['postal_code','Enter a five-digit US ZIP code.']];
          const bad=issues.find(([key])=>{
            const value=String(form.get(key)??'').trim();
            return key==='state'?!/^[a-z]{2}$/i.test(value):key==='postal_code'?!/^\d{5}(?:-\d{4})?$/.test(value):!value;
          });
          if(bad){setError(bad[1]);(element.elements.namedItem(bad[0]) as HTMLInputElement|null)?.focus();return;}
        }
        if(!agreed){setError('Check the consent box to continue to Stripe.');return;}
        const shipping=ordersEnabled?{name:form.get('name'),address:{line1:form.get('line1'),city:form.get('city'),
          state:form.get('state'),postal_code:form.get('postal_code'),country:'US'}}:undefined;
        void action({type:'setup',consent:'winner-charge-v1',roomId,...(shipping?{shipping}:{})});
      }}>
      {ordersEnabled&&<fieldset className="grid min-w-0 gap-2 [&_input]:w-full sm:grid-cols-2">
        <legend>Sandbox shipping address (fictional details only)</legend>
        <label>Recipient<input className="block max-w-full" name="name" maxLength={120} required/></label>
        <label>Street<input className="block max-w-full" name="line1" maxLength={150} required/></label>
        <label>City<input className="block max-w-full" name="city" maxLength={100} required/></label>
        <label>State<input className="block max-w-full" name="state" maxLength={2} required/></label>
        <label>ZIP<input className="block max-w-full" name="postal_code" maxLength={10} required/></label>
      </fieldset>}
      <label className="flex items-start gap-2 py-2">
        <input type="checkbox" name="auctionConsent" required checked={agreed} onChange={e=>setAgreed(e.target.checked)}/>
        <span>I authorize the Sandbox card check and the final test charge if I win.</span>
      </label>
      <button type="submit" disabled={busy||cardNotice==='checking'} className="button min-h-11 w-full sm:w-auto">{busy?'Opening Stripe…':'Continue to Stripe to add a test card'}</button>
      {error&&<p role="alert">{error}</p>}
      </form>
      <button type="button" className="button min-h-11 w-full justify-self-start sm:w-auto"
        disabled={busy||cardNotice==='checking'} onClick={()=>void call.current?.current(true)}>Check card status</button>
    </section>}
    {!snapshot.seller&&canBid&&<form onSubmit={bid} className="flex flex-wrap items-end gap-2">
      <label className="min-w-0">Your bid (USD)
        <input className="block max-w-full" type="number" inputMode="decimal" step="0.01" value={amount}
          placeholder={(snapshot.nextCents/100).toFixed(2)} onChange={e=>setAmount(e.target.value)}/>
      </label>
      <button type="submit" disabled={busy} className="primary min-h-11">Place bid</button>
    </form>}
    {snapshot.seller&&open&&<button type="button" disabled={busy} className="button min-h-11"
      onClick={()=>void action({type:'cancel',roundId:snapshot.roundId,...(ordersEnabled?{roomId}:{})})}>Cancel auction (keep streaming)</button>}
    {error&&<p role="alert" className="text-amber-200">{error}</p>}
  </section>;
}
