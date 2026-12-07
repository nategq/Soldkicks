'use client';

import Link from 'next/link';
import {useEffect,useState} from 'react';
import {getBag,saveBag,useBag} from './bag-store';
import {groupBag,type BagProduct} from '@/lib/shopping-bag';

const price=(value:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value/100);

export default function ShoppingBag(){
  const entries=useBag();
  const ids=entries.map(entry=>entry.listingId).join(',');
  const [result,setResult]=useState<{ids:string;items?:BagProduct[]}>();
  const [retry,setRetry]=useState(0);
  const [saveFailed,setSaveFailed]=useState(false);
  useEffect(()=>{
    if(!ids)return;
    const controller=new AbortController();
    const query=new URLSearchParams();
    ids.split(',').forEach(id=>query.append('id',id));
    void fetch('/api/cart/items?'+query,{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error('Availability could not load.');
        const body=await response.json();
        if(!controller.signal.aborted)setResult({ids,items:body.items});
      })
      .catch(()=>{if(!controller.signal.aborted)setResult({ids});});
    return ()=>controller.abort();
  },[ids,retry]);

  const remove=(id:string)=>setSaveFailed(!saveBag(getBag().filter(entry=>entry.listingId!==id)));
  if(!entries.length)return <p>Your shopping bag is empty.</p>;
  if(result?.ids!==ids)return <p role="status">Checking listing availability…</p>;
  if(!result.items)return <p role="status">Could not check availability. Your items are still saved. <button type="button" onClick={()=>setRetry(value=>value+1)}>Try again</button></p>;
  const {groups,missing}=groupBag(entries,result.items);
  return <div className="space-y-4">
    {saveFailed&&<p role="status">This browser could not update your bag.</p>}
    {groups.map(group=><section key={group.key} className="rounded-xl border border-white/10 p-4 space-y-3">
      <h2 className="font-bold">{group.name}</h2>
      {group.rows.map(({entry,product})=><article key={entry.listingId} className="space-y-1 border-t border-white/10 pt-3">
        <h3 className="font-semibold">{product.title}</h3>
        <p>{product.size} · {price(product.unitPriceCents)} each</p>
        <p>{entry.quantity} saved · {product.available?product.available+' currently available':'Currently unavailable'}</p>
        <div className="flex flex-wrap gap-2">
          <Link className="button min-h-11" href={'/marketplace?listing='+entry.listingId}>View Listing</Link>
          <button className="min-h-11" type="button" aria-label={'Remove '+product.title+' '+product.size} onClick={()=>remove(entry.listingId)}>Remove</button>
        </div>
      </article>)}
    </section>)}
    {missing.map(entry=><p key={entry.listingId}>Listing no longer available. <button type="button" onClick={()=>remove(entry.listingId)}>Remove</button></p>)}
  </div>;
}
