'use client';
import {useState,type FormEvent} from 'react';
import LocalizedFootwear from '@/components/LocalizedFootwear';
import type {LocalizedFootwearItem} from '@/lib/localized-footwear';

export default function SandboxAuctionTools({adminMode,initialAuction,setup}:{adminMode:boolean;initialAuction:string;setup:string}){
  const [auctionId,setAuctionId]=useState(initialAuction);
  const [mode,setMode]=useState<'timed'|'live'>('timed');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [roomId,setRoomId]=useState('');
  const [bidCents,setBidCents]=useState(0);
  const [preview,setPreview]=useState<{auctionId:string;sneaker:LocalizedFootwearItem&{model_name:string}}|null>(null);
  const [pendingBid,setPendingBid]=useState<Record<string,unknown>|null>(null);

  async function send(payload:Record<string,unknown>){
    if(busy)return null;
    setBusy(true);
    try{
      const response=await fetch('/api/official-auction-sandbox',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result=await response.json();
      if(!response.ok){setNotice(result.error??'Sandbox action failed.');return null;}
      setNotice(result.message??[result.status,result.orderId?'Test order '+result.orderId:null,
        result.releasePending?'Holds still awaiting release: '+result.releasePending:null].filter(Boolean).join(' · '));
      return result;
    }catch{setNotice('Connection interrupted. Retry the same test action to reconcile it.');return null;}
    finally{setBusy(false);}
  }
  function value(form:FormData,key:string){return String(form.get(key)??'').trim();}
  async function open(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const f=new FormData(event.currentTarget);
    const res=await send({action:'open',listingId:value(f,'listingId'),mode,...(mode==='live'?{roomId:value(f,'roomId')}:{}),
      openingCents:Number(f.get('openingCents')),durationSeconds:Number(f.get('durationSeconds'))});
    if(res?.auction_id)setAuctionId(res.auction_id);
  }
  async function bid(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const f=new FormData(event.currentTarget);
    const draft=pendingBid??{action:'bid',auctionId,bidId:crypto.randomUUID(),amountCents:bidCents,setupSessionId:setup,
      ...(roomId?{roomId}:{}),consent:f.has('consent'),
      shipping:{name:value(f,'name'),address:{line1:value(f,'line1'),city:value(f,'city'),state:value(f,'state'),
        postal_code:value(f,'postal'),country:'US'}}};
    setPendingBid(draft);
    const res=await send(draft);
    if(res&&typeof res.status==='string'&&res.status!=='pending')setPendingBid(null);
  }

  return <div className="grid gap-4">
    {adminMode&&<form className="panel grid gap-2" onSubmit={event=>void open(event)}>
      <h2>Reserve one Official pair</h2>
      <label>Official listing ID<input name="listingId" required/></label>
      <label>Mode<select value={mode} onChange={event=>setMode(event.target.value==='live'?'live':'timed')}>
        <option value="timed">Timed storefront test</option><option value="live">Live room test</option>
      </select></label>
      {mode==='live'&&<label>Owned live room ID<input name="roomId" required/></label>}
      <label>Duration in seconds<input name="durationSeconds" type="number" required min={10} max={mode==='live'?600:86400} defaultValue={60}/></label>
      <label>Opening bid in cents<input name="openingCents" type="number" required min={500} defaultValue={5000}/></label>
      <button className="primary" disabled={busy}>Open test auction</button>
    </form>}
    <section className="panel grid gap-2">
      <h2>Test auction</h2>
      <label>Auction ID<input value={auctionId} onChange={e=>{if(!pendingBid)setAuctionId(e.target.value);}} readOnly={busy||Boolean(pendingBid)}/></label>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy||!auctionId} onClick={()=>void send({action:'read',auctionId}).then(result=>{
          if(result){
            setRoomId(result.roomId??'');
            setPreview(result.sneaker?{auctionId:result.auctionId,sneaker:result.sneaker}:null);
            if(!pendingBid)setBidCents(result.nextBidCents??result.openingCents??0);
          }
        })}>Refresh auction</button>
        <button type="button" disabled={busy||!auctionId} onClick={()=>void send({action:'setup',auctionId,requestId:crypto.randomUUID()}).then(result=>{
          if(result?.url)window.location.assign(result.url);
        })}>Open Stripe Sandbox card form</button>
        {adminMode&&<button type="button" disabled={busy||!auctionId} onClick={()=>void send({action:'settle',auctionId})}>Settle after close / retry</button>}
      </div>
      {preview?.auctionId===auctionId&&<div className="flex flex-wrap items-center gap-2 text-sm">
        <strong>{preview.sneaker.brand} {preview.sneaker.model_name}</strong>
        <LocalizedFootwear item={preview.sneaker}/>
      </div>}
      {pendingBid&&<p>Pending test reference: {String(pendingBid.bidId)}</p>}
      {setup&&<form onSubmit={event=>void bid(event)} className="grid gap-2">
        <h3>Place a test bid</h3>
        <label>Bid in cents<input type="number" min={500} value={bidCents||''} required
          readOnly={busy||Boolean(pendingBid)} onChange={e=>setBidCents(Number(e.target.value))}/></label>
        <label>Live room ID (live tests only)<input value={roomId} readOnly={busy||Boolean(pendingBid)} onChange={e=>setRoomId(e.target.value)}/></label>
        <label>Synthetic name<input name="name" required/></label>
        <label>Synthetic US street address<input name="line1" required/></label>
        <label>City<input name="city" required/></label>
        <label>State<input name="state" maxLength={2} required/></label>
        <label>ZIP code<input name="postal" required/></label>
        <label><input className="!w-auto" name="consent" type="checkbox" required/> Authorize this test amount and capture it only if I win.</label>
        <button className="primary" disabled={busy||!auctionId}>Place or reconcile test bid</button>
      </form>}
    </section>
    {adminMode&&<form className="panel grid gap-2" onSubmit={event=>{
      event.preventDefault();
      const f=new FormData(event.currentTarget);
      void send({action:'reconcile',auctionId,bidId:value(f,'bidId'),intentId:value(f,'intentId')});
    }}>
      <h2>Reconcile an unresolved test hold</h2>
      <label>Test bid ID<input name="bidId" required/></label>
      <label>Test PaymentIntent ID<input name="intentId" required/></label>
      <button disabled={busy||!auctionId}>Verify on Stripe Sandbox</button>
    </form>}
    {notice&&<p className="panel" role="status">{notice}</p>}
  </div>;
}
