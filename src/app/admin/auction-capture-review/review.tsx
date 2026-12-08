'use client';
import {useCallback,useEffect,useState} from 'react';

type Item={roundId:string;grossCents:number;createdAt:string};
const adminPath='/api/admin/auction-capture-review',pilotPath='/api/seller/auction-capture-review';
type ReviewPath=typeof adminPath|typeof pilotPath;
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
async function fetchItems(path:ReviewPath,signal?:AbortSignal):Promise<Item[]|null>{
 try{
  const r=await fetch(path,{cache:'no-store',signal}),d=await r.json();
  return r.ok&&d.state==='ready'&&Array.isArray(d.items)?d.items:null;
 }catch{return null;}
}
export default function CaptureReview({pilotSeller=false}:{pilotSeller?:boolean}){
 const path=pilotSeller?pilotPath:adminPath;
 const [items,setItems]=useState<Item[]>([]),[status,setStatus]=useState('Checking pending reviews…');
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const sync=useCallback((next:Item[]|null)=>{
  setItems(next??[]);
  setStatus(!next?'Payment review is unavailable. No payment or inventory was changed.':
   next.length?'':'No pending payments to review.');
 },[]);
 useEffect(()=>{
  const abort=new AbortController();
  void fetchItems(path,abort.signal).then(next=>{if(!abort.signal.aborted)sync(next);});
  return ()=>abort.abort();
 },[path,sync]);
 async function record(roundId:string,refundId:string){
  setBusy(true);setNotice('');
  try{
   const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({roundId,refundId})}),d=await r.json();
   if(!r.ok||!['recorded','duplicate'].includes(d.state))throw new Error();
   setNotice(d.state==='recorded'?'Existing Stripe refund verified and recorded.':'That verified refund is already recorded.');
   sync(await fetchItems(path));
  }catch{setNotice('Refund not recorded. Check the exact Stripe refund before trying again.');}
  finally{setBusy(false);}
 }
 return <div className="space-y-3" aria-busy={busy}>
  {status&&<p role="status">{status}</p>}
  {notice&&<p role="status">{notice}</p>}
  {items.map(item=><form key={item.roundId} className="panel space-y-2"
   onSubmit={e=>{e.preventDefault();void record(item.roundId,String(new FormData(e.currentTarget).get('refundId')||'').trim());}}>
   <p><strong>{money.format(item.grossCents/100)}</strong> · <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></p>
   <p className="break-all">Round: {item.roundId}</p>
   <label className="block">Existing Stripe refund ID
    <input className="block w-full" name="refundId" required pattern="re_[A-Za-z0-9]{4,120}" autoComplete="off"/>
   </label>
   <button type="submit" disabled={busy}>Verify and record refund</button>
  </form>)}
 </div>;
}
