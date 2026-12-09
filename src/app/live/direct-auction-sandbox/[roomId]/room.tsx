'use client';
import {useState} from 'react';
import {dollars} from '@/lib/market';
import type {buildMultiSellerSandboxBrowser} from '@/lib/soldkicks-multi-seller-auction-sandbox-browser.mjs';

type State=NonNullable<Awaited<ReturnType<ReturnType<typeof buildMultiSellerSandboxBrowser>['view']>>>;
const api='/api/live/direct-auction-sandbox/room';
export default function BrowserRoom({initial}:{initial:State}){
 const [x,setX]=useState(initial),[lot,setLot]=useState(''),[price,setPrice]=useState(''),[busy,setBusy]=useState(false),[note,setNote]=useState('');
 async function refresh(){
   const r=await fetch(api+'?roomId='+encodeURIComponent(initial.roomId),{cache:'no-store'});
   if(!r.ok)throw Error();
   const v=await r.json();
   if(v?.roomId!==initial.roomId||v.role!==initial.role||v.testMode!==true||v.canBid!==false)throw Error();
   setX(v);
 }
 async function run(action?:Record<string,unknown>){
   setBusy(true);setNote('');
   try{
     if(action){
       const r=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...action,roomId:initial.roomId})});
       if(!r.ok)throw Error();
     }
     await refresh();
   }catch{setNote('This rehearsal action could not be confirmed. Refresh status to try again.');}
   finally{setBusy(false);}
 }
 return <section className="panel mx-auto max-w-3xl space-y-4">
   <h1>Private auction rehearsal</h1>
   <p>{x.role==='seller'?'Seller test seat':'Buyer test seat'} · No bidding or card payments from this page.</p>
   <p role="status">{x.state==='idle'?'No auction draft yet':x.state==='preparing'?'Draft prepared · No countdown':x.state}</p>
   {'nextCents' in x&&x.nextCents!==null&&<p>Next amount: {dollars(x.nextCents)}</p>}
   {'readyCount' in x&&typeof x.readyCount==='number'&&<p>{x.readyCount} of 2 test buyers ready</p>}
   {x.role==='seller'&&x.state==='idle'&&<form className="space-y-3" onSubmit={e=>{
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
   <button type="button" className="button" disabled={busy} onClick={()=>void run()}>Refresh status</button>
   {note&&<p role="alert">{note}</p>}
 </section>;
}
