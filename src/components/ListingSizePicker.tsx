'use client';
import Link from 'next/link';
import AddToShoppingBag from './AddToShoppingBag';
import {useEffect,useState} from 'react';
import {buyableVariants,maximumVariantQuantity,selectedVariant,type BuyableVariant} from '@/lib/buyer-listing-variants';
import {dollars,send,type Listing} from '@/lib/market';
import {localizedFootwear} from '@/lib/localized-footwear';
import {maxBagQuantity} from '@/lib/shopping-bag';

type Stock={options:BuyableVariant[];error:boolean};
export default function ListingSizePicker({item,userId,testCheckout}:{item:Listing;userId:string|null;testCheckout:boolean}){
  const [stock,setStock]=useState<Stock|null>(null);
  const [listingId,setListingId]=useState<string|null>(null);
  const [requested,setRequested]=useState(1);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    if(!item.listing_group_id)return;
    const group=item.listing_group_id;
    const controller=new AbortController();
    let inFlight=false;
    const read=async()=>{
      if(document.visibilityState!=='visible'||inFlight)return;
      inFlight=true;
      try {
        const result=await fetch('/api/listings/variants?'+new URLSearchParams({listing:item.id,group}),{signal:controller.signal,cache:'no-store'});
        if(!result.ok)throw new Error('Could not load sizes');
        const body=await result.json();
        if(!Array.isArray(body.options))throw new Error('Could not load sizes');
        if(!controller.signal.aborted)setStock({options:buyableVariants(body.options,group),error:false});
      }catch{if(!controller.signal.aborted)setStock({options:[],error:true});}
      finally{inFlight=false;}
    };
    void read();
    const timer=window.setInterval(read,30_000);
    document.addEventListener('visibilitychange',read);
    return ()=>{controller.abort();window.clearInterval(timer);document.removeEventListener('visibilitychange',read);};
  },[item.id,item.listing_group_id,revision]);

  const option=selectedVariant(stock?.options??[],listingId,item.id);
  const stockLimit=option?Math.min(maxBagQuantity,option.available_units):1;
  const quantity=Math.min(requested,stockLimit);
  if(!stock)return <p role="status" className="muted text-sm">Checking sizes…</p>;
  if(stock.error)return <p role="status" className="muted text-sm">Size availability could not load. <button type="button" onClick={()=>setRevision(i=>i+1)}>Try again</button></p>;
  if(!option)return <p role="status" className="muted text-sm">No sizes are currently in stock.</p>;
  const confirmable=testCheckout&&item.is_official&&item.model_name.startsWith('Sandbox QA ')&&userId!==item.seller_id;
  const testLimit=maximumVariantQuantity(option);
  async function buy(){
    if(!confirmable||!userId||!option||busy||quantity>testLimit)return;
    setBusy(true);setMessage('');
    try{
      const response=await send('official-variant-sandbox',{action:'start',listingId:option.listing_id,quantity});
      const destination=new URL(response.url);
      if(destination.origin!=='https://checkout.stripe.com')throw new Error('Stripe Sandbox checkout is unavailable.');
      window.location.assign(destination.href);
    }catch(error){setMessage(error instanceof Error?error.message:'Could not start test checkout.');setRevision(i=>i+1);}
    finally{setBusy(false);}
  }
  return <section aria-label="Size inventory" className="space-y-2">
    <div className="flex flex-wrap gap-2">
      <label className="min-w-28">Size
        <select value={option.listing_id} disabled={busy} onChange={event=>{setListingId(event.target.value);setRequested(1);setMessage('');}}>
          {stock.options.map(row=><option key={row.listing_id} value={row.listing_id}>
            {localizedFootwear({...row,brand:item.brand},typeof navigator==='undefined'?[]:navigator.languages).label} · {dollars(row.price_cents)}
          </option>)}
        </select>
      </label>
      <label className="w-28">Quantity
        <input type="number" min={1} max={stockLimit} step={1} value={quantity} disabled={busy}
          onChange={event=>{const n=event.currentTarget.valueAsNumber;setRequested(Number.isInteger(n)?Math.max(1,Math.min(n,stockLimit)):1);}}/>
      </label>
    </div>
    <p className="muted text-sm">{option.available_units} available{confirmable&&testLimit<stockLimit?' · '+testLimit+' per test payment':''}</p>
    <p className="font-bold tabular-nums" aria-live="polite">{dollars(option.price_cents*quantity)}{quantity>1&&<small className="muted"> · {dollars(option.price_cents)} each</small>}</p>
    {userId!==item.seller_id&&<AddToShoppingBag key={option.listing_id} listingId={option.listing_id} quantity={quantity} available={stockLimit}/>}
    {confirmable&&(userId?<button className="primary" type="button" disabled={busy||quantity>testLimit} onClick={()=>void buy()}>{busy?'Starting test checkout…':'Test Buy Now · '+dollars(option.price_cents*quantity)}</button>:<Link href="/login" className="button">Sign in with a Sandbox test account</Link>)}
    {!confirmable&&<p className="muted text-sm">Save in-stock sizes to your bag. Direct checkout is not available for this listing yet.</p>}
    {message&&<p role="status" className="text-sm">{message}</p>}
  </section>;
}
