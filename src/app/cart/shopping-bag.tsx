'use client';
import Image from 'next/image';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {dollars,send} from '@/lib/market';
import {bagPendingKey,groupBag,isBagId,type BagProduct} from '@/lib/shopping-bag';
import {saveBag,useBag} from './bag-store';

const browse='/marketplace?tab=sneakers';
export default function ShoppingBag({userId,cancelled}:{userId:string|null;cancelled:boolean}){
  const entries=useBag();
  const ids=entries.map(entry=>entry.listingId).join(',');
  const [stock,setStock]=useState<{key:string;items:BagProduct[];error:boolean}>();
  const [notice,setNotice]=useState<{key:string;message:string}>();
  const [busy,setBusy]=useState<string>();
  const [retry,refresh]=useState(0);
  const [ready,setReady]=useState(false);
  useEffect(()=>{
    const timer=window.setTimeout(()=>setReady(true),0);
    return ()=>window.clearTimeout(timer);
  },[]);
  useEffect(()=>{
    if(!ids)return;
    const request=new AbortController();
    const query=new URLSearchParams(ids.split(',').map(id=>['id',id]));
    void fetch('/api/cart/items?'+query,{signal:request.signal,cache:'no-store'}).then(async response=>{
      if(!response.ok)throw new Error('Could not refresh');
      const body=await response.json();
      if(!Array.isArray(body.items))throw new Error('Could not refresh');
      if(!request.signal.aborted)setStock({key:ids,items:body.items,error:false});
    }).catch(()=>{if(!request.signal.aborted)setStock({key:ids,items:[],error:true});});
    return ()=>request.abort();
  },[ids,retry]);
  const checked=stock?.key===ids?stock:undefined;
  const {groups,missing}=groupBag(entries,checked?.items??[]);
  function update(listingId:string,quantity:number){
    if(!saveBag(entries.flatMap(entry=>entry.listingId!==listingId?[entry]:quantity===0?[]:[{...entry,quantity}]))){
      setNotice({key:'bag',message:'This browser could not update your bag.'});
    }else setNotice(undefined);
  }
  async function checkout(group:typeof groups[number],single?:BagProduct){
    if(!userId||busy)return;
    setBusy(group.key);setNotice(undefined);
    try{
      const items=single?[{listingId:single.id,quantity:1}]:group.rows.map(row=>row.entry);
      const direct=Boolean(single)||(items.length===1&&items[0].quantity===1&&group.rows[0].product.singleCheckout);
      if(!direct)return;
      const result=await send('checkout',{listingId:items[0].listingId,fromCart:true});
      const url=new URL(result.url);
      if(url.origin!=='https://checkout.stripe.com')throw new Error('Checkout could not be opened securely. Your bag is saved.');
      if(direct&&isBagId(result.orderId)){
        try{window.localStorage.setItem(bagPendingKey,result.orderId+':'+items[0].listingId);}catch{/* Safe to continue without automatic bag cleanup. */}
      }
      window.location.assign(url.href);
    }catch(error){setNotice({key:group.key,message:error instanceof Error?error.message:'Checkout could not be opened.'});}
    finally{setBusy(undefined);}
  }
  return <section className="mx-auto max-w-4xl space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1>Shopping Bag</h1><Link className="button min-h-11" href={browse}>Continue Shopping</Link></div>
    {cancelled&&<p className="panel" role="status">Checkout canceled. Your bag is saved, and you can try again when ready.</p>}
    {notice?.key==='bag'&&<p role="status">{notice.message}</p>}
    {!ready||entries.length>0&&!checked?<p className="panel" role="status">Checking your bag…</p>:entries.length===0?<p className="panel">Your bag is empty. Add available pairs from the marketplace.</p>:checked?.error?
      <div className="panel space-y-2"><p role="status">Couldn’t refresh availability. Your items are still saved.</p><button type="button" onClick={()=>refresh(n=>n+1)}>Try again</button></div>:<>
      <p className="muted text-sm">Items stay saved in this browser and are organized by store. Combined checkout isn’t available yet; available Official Drops can still be purchased separately.</p>
      {groups.map(group=>{
        const subtotal=group.rows.reduce((sum,{entry,product})=>sum+entry.quantity*product.unitPriceCents,0);
        const single=group.rows.length===1&&group.rows[0].entry.quantity===1&&group.rows[0].product.singleCheckout;
        const badStock=group.rows.some(({entry,product})=>entry.quantity>product.available||product.sellerId===userId);
        return <div className="panel min-w-0 space-y-3" key={group.key}>
          <h2>{group.name}</h2>
          <ul className="divide-y divide-zinc-700">
            {group.rows.map(({entry,product})=><li key={entry.listingId} className="grid min-w-0 grid-cols-[4rem_minmax(0,1fr)] gap-3 py-3">
              {product.photo?<Image unoptimized src={product.photo} alt={product.title} width={64} height={64} className="aspect-square rounded object-cover"/>:<span className="grid size-16 place-items-center rounded bg-zinc-900 text-center text-xs">No photo</span>}
              <div className="min-w-0 space-y-1">
                <Link className="font-semibold underline" href={'/marketplace?listing='+entry.listingId}>{product.title}</Link>
                <p className="muted text-sm">{product.size} · {product.condition}</p>
                <p className="text-sm">{dollars(product.unitPriceCents)} each · <strong>{dollars(product.unitPriceCents*entry.quantity)}</strong></p>
                <p className="muted text-xs">{product.shippingEstimate} {product.shippingCostCents===0&&'No separate shipping charge for single-pair checkout.'}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {product.available>0&&<label className="flex items-center gap-1 text-sm">Quantity
                    <input className="!w-24" type="number" min={1} max={product.available} step={1} inputMode="numeric"
                      aria-label={'Quantity for '+product.title+' '+product.size} key={entry.quantity}
                      defaultValue={entry.quantity} disabled={Boolean(busy)}
                      onBlur={event=>{
                        const n=event.currentTarget.valueAsNumber;
                        const resolved=Number.isInteger(n)?Math.max(1,Math.min(n,product.available)):entry.quantity;
                        event.currentTarget.value=String(resolved);
                        if(resolved!==entry.quantity)update(entry.listingId,resolved);
                      }}
                      onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}}}/>
                  </label>}
                  <button type="button" disabled={Boolean(busy)} onClick={()=>update(entry.listingId,0)}>Remove</button>
                  {!single&&userId&&product.singleCheckout&&product.available>0&&product.sellerId!==userId&&<button type="button" disabled={Boolean(busy)} onClick={()=>void checkout(group,product)}>Buy this pair separately</button>}
                </div>
                {product.available===0&&<p className="text-sm">Sold Out</p>}
                {entry.quantity>product.available&&product.available>0&&<p className="text-sm">Only {product.available} available. Adjust the quantity to continue.</p>}
                {product.sellerId===userId&&<p className="text-sm">This is your listing. Remove it before checking out.</p>}
              </div>
            </li>)}
          </ul>
          <dl className="space-y-1 border-t border-zinc-700 pt-3 text-sm">
            <div className="flex justify-between gap-3"><dt>Item subtotal</dt><dd className="font-bold">{dollars(subtotal)}</dd></div>
            <div className="flex justify-between gap-3"><dt>Shipping cost</dt><dd className="text-right">{single?'$0.00 additional':'Not available for combined checkout yet'}</dd></div>
          </dl>
          <Link href="/buyer-protection" className="inline-flex w-fit rounded-full border border-[#006BB6]/85 px-2 py-0.5 text-xs font-semibold text-sky-200">SoldKicks Buyer Protection</Link>
          {notice?.key===group.key&&<p role="status" className="text-sm">{notice.message}</p>}
          {userId?(single?<button className="primary min-h-11" type="button" onClick={()=>void checkout(group)} disabled={badStock||Boolean(busy)}>{busy===group.key?'Opening checkout…':'Check Out'}</button>:
            <p className="muted text-sm">{group.key==='official'?'Combined checkout is not available for this bag.':'Independent-seller checkout is not available yet.'}</p>):
            <Link className="button primary min-h-11" href="/login">Sign In to Check Out</Link>}
        </div>;
      })}
      {missing.length>0&&<section className="panel space-y-2"><h2>Unavailable Items</h2><p>These listings are no longer available. They won’t be charged.</p>
        {missing.map(entry=><div key={entry.listingId} className="flex flex-wrap items-center gap-2"><Link href={'/marketplace?listing='+entry.listingId}>Sold Out or removed listing</Link><button type="button" disabled={Boolean(busy)} onClick={()=>update(entry.listingId,0)}>Remove</button></div>)}
      </section>}
    </>}
  </section>;
}
