'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {dollars} from '@/lib/market';

const api='/api/sandbox/auction-winner-charge';
type Snapshot={roomId:string;roundId:string;listingId:string;seller:boolean;serverNow:string;startsAt:string;endsAt:string;
 state:'open'|'closed'|'canceled'|'charging'|'paid'|'failed';topCents:number|null;nextCents:number;active:boolean;restarted:boolean};

type StartListing={id:string;label:string;cents:number};
export default function SandboxWinnerAuction({roomId,ordersEnabled=false,startListings}:{roomId:string;ordersEnabled?:boolean;startListings?:StartListing[]}){
  const [selected,setSelected]=useState('');
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [now,setNow]=useState<number|null>(null);
  const [error,setError]=useState('');
  const [amount,setAmount]=useState('');
  const [agreed,setAgreed]=useState(false);
  const [busy,setBusy]=useState(false);
  const pending=useRef<{round:string;amount:number;bidId:string}|null>(null);
  const offset=useRef(0);
  const call=useRef<{current:()=>Promise<void>}|null>(null);
  useEffect(()=>{
    let active=true, inFlight=false;
    const refresh=async()=>{
      if(!active||inFlight)return;
      inFlight=true;
      try {
        const r=await fetch(api+'?roomId='+encodeURIComponent(roomId),{cache:'no-store'});
        if(!active)return;
        if(r.status===404){setSnapshot(null);return;}
        if(!r.ok)return;
        const data:Snapshot=await r.json();
        if(!active||data.roomId!==roomId)return;
        offset.current=Date.parse(data.serverNow)-Date.now();
        setSnapshot(data);setNow(Date.now()+offset.current);
      }catch{/* Keep the last known state until the next refresh. */}
      finally{inFlight=false;}
    };
    call.current={current:refresh};
    void refresh();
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
  const open=!!snapshot?.active&&state==='open'&&remaining!==null&&remaining>0&&now!==null&&now>=Date.parse(snapshot.startsAt);
  const label=remaining===null?'–:––':Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0');

  async function action(body:Record<string,unknown>){
    setBusy(true);setError('');
    try{
      const r=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      const out=await r.json();
      if(out.url&&body.type==='setup'){window.location.assign(out.url);return;}
      if(r.ok&&out.state==='accepted'){pending.current=null;setAmount('');}
      else if(out.state==='card_setup_required')setError('Save your card before bidding.');
      else if(out.state==='shipping_required')setError('Set up your auction card and confirm the Sandbox shipping address first.');
      else if(out.state==='card_check_declined')setError('The $10 card check was declined. No bid was placed.');
      else if(out.state==='reconcile')setError('Checking with Stripe. Retry the same amount to check your bid.');
      else if(!r.ok&&body.type==='start')setError(out.error??'Could not start the Sandbox auction.');
      else if(!r.ok)setError('This action is unavailable. Check the current auction and try again.');
      await call.current?.current();
    }catch{setError('The response was interrupted. Retry the same amount to check your bid.');}
    finally{setBusy(false);}
  }
  function bid(e:FormEvent){
    e.preventDefault();
    if(!snapshot||!open)return;
    const cents=amount===''?snapshot.nextCents:Math.round(Number(amount)*100);
    if(!Number.isSafeInteger(cents)||cents<snapshot.nextCents||cents>1000000){
      setError('Enter at least '+dollars(snapshot.nextCents)+' and no more than $10,000.');return;
    }
    const old=pending.current;
    const bidId=old?.round===snapshot.roundId&&old.amount===cents?old.bidId:crypto.randomUUID();
    pending.current={round:snapshot.roundId,amount:cents,bidId};
    void action({type:'bid',roundId:snapshot.roundId,bidId,amountCents:cents,...(ordersEnabled?{roomId}:{})});
  }

  if(!snapshot?.active){
    if(!startListings)return null;
    return <section className="panel space-y-2" aria-label="Start Sandbox auction">
      <h2 className="font-bold">Start Sandbox auction</h2>
      <p>Pick one queued sneaker. This opens a five-minute test round without stopping your broadcast. Use test cards only.</p>
      <form className="grid gap-2" onSubmit={event=>{
        event.preventDefault();
        if(startListings.some(item=>item.id===selected))void action({type:'start',roomId,listingId:selected});
      }}>
        <label>Queued sneaker <select required value={selected} onChange={event=>setSelected(event.target.value)}>
          <option value="">Select a sneaker</option>
          {startListings.map(item=><option key={item.id} value={item.id}>{item.label} · {dollars(item.cents)}</option>)}
        </select></label>
        <button type="submit" disabled={busy||!selected} className="primary min-h-11">Start Auction</button>
      </form>
      {error&&<p role="alert">{error}</p>}
    </section>;
  }
  return <section className="rounded-2xl border border-sky-800 bg-zinc-950 p-3 text-sm space-y-2" aria-label="Sandbox auction">
    <h2 className="text-base font-bold text-sky-200">Sandbox live auction</h2>
    {state==='open'&&<p><span aria-label="Time remaining" className="font-bold tabular-nums">{label}</span>
      {snapshot.topCents!==null?' · High bid '+dollars(snapshot.topCents):' · Opening bid '+dollars(snapshot.nextCents)}</p>}
    <p role="status">
      {snapshot.restarted&&state==='open'&&'The previous payment failed. A new round is open. '}
      {due&&'Confirming payment. The winner is not final yet.'}
      {state==='paid'&&'Payment confirmed. The auction is complete.'}
      {state==='canceled'&&'Auction canceled. No winner was charged.'}
      {state==='closed'&&'Auction ended without a paid winner.'}
      {state==='failed'&&'Payment failed. No order was confirmed.'}
    </p>
    {!snapshot.seller&&open&&<details>
      <summary className="cursor-pointer text-sky-300">Save or review your auction card</summary>
      <p>Your first bid each round triggers a temporary $10 card check. SoldKicks cancels it immediately. Your bank may still show it as pending for a while. Raises do not trigger another hold. If you win, we charge your saved card for the final bid.</p>
      <form className="space-y-2" onSubmit={event=>{
        event.preventDefault();
        const form=new FormData(event.currentTarget);
        const shipping=ordersEnabled?{name:form.get('name'),address:{line1:form.get('line1'),city:form.get('city'),
          state:form.get('state'),postal_code:form.get('postal_code'),country:'US'}}:undefined;
        void action({type:'setup',consent:'winner-charge-v1',roomId,...(shipping?{shipping}:{})});
      }}>
      {ordersEnabled&&<fieldset className="grid gap-2 sm:grid-cols-2">
        <legend>Sandbox shipping address (use fictional details)</legend>
        <label>Recipient<input className="block max-w-full" name="name" maxLength={120} required/></label>
        <label>Street<input className="block max-w-full" name="line1" maxLength={150} required/></label>
        <label>City<input className="block max-w-full" name="city" maxLength={100} required/></label>
        <label>State<input className="block max-w-full" name="state" maxLength={2} required/></label>
        <label>ZIP<input className="block max-w-full" name="postal_code" maxLength={10} required/></label>
      </fieldset>}
      <label className="flex items-start gap-2 py-2">
        <input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)}/>
        <span>I authorize this card check and the final charge if I win.</span>
      </label>
      <button type="submit" disabled={busy||!agreed} className="button min-h-11">Set up card</button>
      </form>
    </details>}
    {!snapshot.seller&&open&&<form onSubmit={bid} className="flex flex-wrap items-end gap-2">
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
