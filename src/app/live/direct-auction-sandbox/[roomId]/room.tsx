'use client';
import {useEffect,useRef,useState} from 'react';
import DirectAuctionWinnerAuthentication from '@/components/DirectAuctionWinnerAuthentication';
import {sandboxWinnerSeat} from '@/lib/soldkicks-sandbox-winner-ui.mjs';
import {dollars} from '@/lib/market';
import type {buildMultiSellerSandboxBrowser} from '@/lib/soldkicks-multi-seller-auction-sandbox-browser.mjs';

type State=NonNullable<Awaited<ReturnType<ReturnType<typeof buildMultiSellerSandboxBrowser>['view']>>>;
const api='/api/live/direct-auction-sandbox/room';
export default function BrowserRoom({initial}:{initial:State}){
 const [x,setX]=useState(initial),[lot,setLot]=useState(''),[price,setPrice]=useState(''),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 const [clock,setClock]=useState(0),received=useRef(Date.now()),bid=useRef<{roundId:string;amount:number;id:string}|null>(null),returned=useRef(false),emptyClose=useRef<string|null>(null);
 useEffect(()=>{if(!x.payments)return;const timer=window.setInterval(()=>setClock(Date.now()-received.current),500);
   return ()=>window.clearInterval(timer);},[x.payments]);
 useEffect(()=>{if(!x.payments)return;const t=window.setInterval(()=>{if(!busy)void refresh().catch(()=>undefined);},2500);
   return ()=>window.clearInterval(t);});
 useEffect(()=>{
   if(returned.current||!x.payments||x.role!=='buyer'||x.state!=='preparing'||!('roundId' in x))return;
   const u=new URL(window.location.href);
   if(u.searchParams.get('auctionCard')!=='complete')return;
   returned.current=true;u.searchParams.delete('auctionCard');window.history.replaceState(null,'',u.pathname+u.search);
   void run({action:'verify',roundId:x.roundId});
 });
 useEffect(()=>{
   if(!x.payments||x.role!=='seller'||x.state!=='settling'||!('roundId' in x)||emptyClose.current===x.roundId)return;
   emptyClose.current=x.roundId;
   // The server closes only an expired round with zero accepted bids.
   void fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({action:'close_empty',roomId:initial.roomId,roundId:x.roundId})})
     .then(async r=>{
       if(!r.ok)return;
       if((await r.json()).state==='closed_entry_review')setNote('Round closed. A test entry authorization still needs operator review.');
       await refresh();
     }).catch(()=>undefined);
 },[x]);
 async function refresh(){
   const r=await fetch(api+'?roomId='+encodeURIComponent(initial.roomId),{cache:'no-store'});
   if(!r.ok)throw Error();
   const v=await r.json();
   if(v?.roomId!==initial.roomId||v.role!==initial.role||v.testMode!==true||typeof v.canBid!=='boolean'||(!initial.payments&&v.canBid))throw Error();
   received.current=Date.now();setClock(0);setX(v);
 }
 async function run(action?:Record<string,unknown>){
   setBusy(true);setNote('');
   try{
     if(action){
       const r=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...action,roomId:initial.roomId})});
       if(!r.ok)throw Error();
       const result=await r.json();
       if(result.state==='setup'){
         const url=new URL(result.url);
         if(url.origin!=='https://checkout.stripe.com'||url.username||url.password)throw Error();
         window.location.assign(url.href);return;
       }
       if(result.state==='accepted')bid.current=null;
       if(result.state==='closed_entry_review')setNote('Round closed. A test entry authorization still needs operator review.');
       if(['awaiting_buyers','preparation_expired','pending','not_ready','verification_pending','verification_required','not_a_raise','conflict','review'].includes(result.state))
         setNote('Not completed: '+String(result.state).replaceAll('_',' ')+'. Check the current test status before retrying.');
     }
     await refresh();
   }catch{setNote('This rehearsal action could not be confirmed. Refresh status to try again.');}
   finally{setBusy(false);}
 }
 const remaining=x.state==='open'&&'endsAt' in x&&x.endsAt&&x.serverNow?Math.max(0,Math.ceil((Date.parse(x.endsAt)-Date.parse(x.serverNow)-clock)/1000)):null;
 const winnerSeat=sandboxWinnerSeat(x,initial.roomId);
 return <section className="panel mx-auto max-w-3xl space-y-4">
   <h1>Private auction rehearsal</h1>
   <p>{x.role==='seller'?'Seller test seat':'Buyer test seat'} · {x.payments?'Stripe Sandbox only. Use test cards and fabricated shipping details.':'No bidding or card payments from this page.'}</p>
   <p role="status">{x.state==='idle'?'No auction draft yet':x.state==='preparing'?'Draft prepared · No countdown':x.state}</p>
   {'nextCents' in x&&x.nextCents!==null&&<p>Next amount: {dollars(x.nextCents)}</p>}
   {'readyCount' in x&&typeof x.readyCount==='number'&&<p>{x.readyCount} of 2 test buyers ready</p>}
   {x.role==='seller'&&['idle','closed'].includes(x.state)&&x.lots.length>0&&<form className="space-y-3" onSubmit={e=>{
     e.preventDefault();
     if(!lot||!/^\d+(?:\.\d{1,2})?$/.test(price))return;
     void run({action:'prepare',listingId:lot,openingCents:Math.round(Number(price)*100)});
   }}>
     <label>Queued test sneaker<select value={lot} onChange={e=>setLot(e.target.value)} required>
       <option value="">Select a sneaker</option>{x.lots.map((l:{id:string;label:string})=><option value={l.id} key={l.id}>{l.label}</option>)}
     </select></label>
     <label>Opening bid (USD)<input type="number" min="5" max="10000" step=".01" value={price} onChange={e=>setPrice(e.target.value)} required/></label>
     <button className="primary" type="submit" disabled={busy||!lot}>Prepare test draft</button>
   </form>}
   {x.role==='seller'&&x.state==='preparing'&&'roundId' in x&&<button type="button" className="button" disabled={busy}
     onClick={()=>void run({action:'cancel',roundId:x.roundId})}>Cancel test draft</button>}
   {x.payments&&x.role==='seller'&&['settling','closed'].includes(x.state)&&'roundId' in x&&
     <button type="button" className="button" disabled={busy}
       onClick={()=>void run({action:'close_empty',roundId:x.roundId})}>Close without an accepted bid</button>}
   {remaining!==null&&<p>Test timer: {remaining}s</p>}
   {x.payments&&x.role==='seller'&&x.state==='preparing'&&'roundId' in x&&<button type="button" className="primary"
     disabled={busy||!('readyCount' in x)||x.readyCount!==2} onClick={()=>void run({action:'start',roundId:x.roundId})}>Start test countdown</button>}
   {x.payments&&x.role==='buyer'&&x.canBid&&'roundId' in x&&x.state==='preparing'&&<>
      {'cardReady' in x&&x.cardReady?<p>Test card verified</p>:<form onSubmit={e=>{e.preventDefault();
        void run({action:'setup',roundId:x.roundId,consentVersion:'soldkicks-direct-auction-card-v1'});}}>
        <label><input type="checkbox" required/> I authorize the temporary $10 test authorization at my first bid (immediately released) and the final winning amount only if I win this test auction.</label>
        <button type="submit" className="primary" disabled={busy}>Continue to Stripe Sandbox</button>
        <button type="button" className="button" disabled={busy} onClick={()=>void run({action:'verify',roundId:x.roundId})}>Verify test card</button>
      </form>}
      {'cardReady' in x&&x.cardReady&&(!('shippingReady' in x)||!x.shippingReady)&&<form className="space-y-2" onSubmit={e=>{
        e.preventDefault();const f=new FormData(e.currentTarget);const get=(k:string)=>String(f.get(k)??'').trim();
        void run({action:'shipping',roundId:x.roundId,address:{name:get('name'),address:{country:'US',line1:get('line1'),
          city:get('city'),state:get('state').toUpperCase(),postal_code:get('postal_code')}}});
      }}>
       <p>Enter a fabricated U.S. test address only. No item is shipped.</p>
       <label>Test name<input name="name" required maxLength={100}/></label>
       <label>Test street<input name="line1" required maxLength={100}/></label>
       <label>Test city<input name="city" required maxLength={80}/></label>
       <label>Test state<input name="state" required pattern="[A-Za-z]{2}"/></label>
       <label>Test ZIP<input name="postal_code" required pattern="[0-9]{5}(-[0-9]{4})?"/></label>
       <button type="submit" className="primary" disabled={busy}>Save test shipping</button>
      </form>}
      {x.readyToBid&&<p>Ready to bid when the host starts.</p>}
   </>}
   {x.payments&&x.role==='buyer'&&x.canBid&&x.readyToBid&&x.state==='open'&&'roundId' in x&&x.nextCents!==null&&remaining!==null&&remaining>0&&
     <button type="button" className="primary" disabled={busy} onClick={()=>{
       const amount=x.nextCents;if(amount===null)return;
       if(!bid.current||bid.current.roundId!==x.roundId||bid.current.amount!==amount)
         bid.current={roundId:x.roundId,amount,id:crypto.randomUUID()};
       void run({action:'bid',roundId:x.roundId,amountCents:amount,bidId:bid.current.id});
     }}>Place test bid at {dollars(x.nextCents)}</button>}
   {winnerSeat&&<DirectAuctionWinnerAuthentication {...winnerSeat} sandbox />}
   <button type="button" className="button" disabled={busy} onClick={()=>void run()}>Refresh status</button>
   {note&&<p role="alert">{note}</p>}
 </section>;
}
