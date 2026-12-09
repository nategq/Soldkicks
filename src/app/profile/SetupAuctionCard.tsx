'use client';
import Link from 'next/link';
import {useState} from 'react';

type Seat={roomId:string;roundId:string;cardReady:boolean;shippingReady:boolean};
export default function SetupAuctionCard({seat,label}:{seat:Seat;label?:string}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const room='/live/direct-auction-sandbox/'+seat.roomId;
  if(seat.cardReady)return <div className="flex flex-wrap items-center justify-between gap-2">
    <p className="font-semibold text-sm">{label&&label+' · '}{seat.shippingReady?'Ready to bid':'Test card verified'}</p>
    <Link href={room} className="button min-h-11">{seat.shippingReady?'Open test room':'Finish test shipping'}</Link>
  </div>;
  return <details className="group rounded-lg border border-[#006BB6]/50 px-3">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-semibold [&::-webkit-details-marker]:hidden">
      <span>{label?label+' · ':''}Add test card</span><span aria-hidden="true" className="transition-transform group-open:rotate-180">⌄</span>
    </summary>
    <form className="space-y-2 pb-3" onSubmit={async event=>{
      event.preventDefault();
      if(busy)return;
      const consent=new FormData(event.currentTarget).get('auction-consent');
      if(consent!=='accepted')return;
      setBusy(true);setError('');
      try{
        const r=await fetch('/api/live/direct-auction-sandbox/room',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({action:'setup',roomId:seat.roomId,roundId:seat.roundId,consentVersion:'soldkicks-direct-auction-card-v1'}),
        });
        if(!r.ok)throw Error();
        const result=await r.json();
        if(result?.state!=='setup'||typeof result.url!=='string')throw Error();
        const target=new URL(result.url);
        if(target.origin!=='https://checkout.stripe.com'||target.username||target.password)throw Error();
        window.location.assign(target.href);
      }catch{setError('Could not open Stripe Sandbox. Reload the dashboard or open the test room and try again.');setBusy(false);}
    }}>
      <label className="flex gap-2 text-sm"><input type="checkbox" name="auction-consent" value="accepted" required className="mt-1 size-4 shrink-0"/>
        <span>I authorize a temporary $10 test hold on my first bid, released after verification, and the final test charge only if I win.</span>
      </label>
      <button type="submit" className="primary min-h-11" disabled={busy}>{busy?'Opening Stripe…':'Continue to Stripe Sandbox'}</button>
      <Link href={room} className="ml-3 inline-block py-2 text-sm underline">Open test room</Link>
      {error&&<p role="alert" className="text-sm">{error}</p>}
    </form>
  </details>;
}
