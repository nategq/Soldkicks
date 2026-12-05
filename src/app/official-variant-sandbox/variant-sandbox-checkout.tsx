'use client';

import {useState} from 'react';

export function VariantSandboxCheckout({initialOrder}:{initialOrder:string}){
  const [listingId,setListingId]=useState('');
  const [quantity,setQuantity]=useState(2);
  const [orderId,setOrderId]=useState(initialOrder);
  const [pending,setPending]=useState(false);
  const [result,setResult]=useState('');
  async function run(action:'start'|'read'|'expire'){
    setPending(true);
    setResult('');
    try{
      const response=await fetch('/api/official-variant-sandbox',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(action==='start'?{action,listingId,quantity}:{action,orderId}),
      });
      const body=await response.json();
      if(!response.ok)throw new Error(body.error??'Test checkout failed.');
      if(action==='start'){
        setOrderId(body.orderId);
        window.location.assign(body.url);
        return;
      }
      setResult(`Test order: ${body.status}. ${body.quantity} pairs, ${(body.amountCents/100).toLocaleString('en-US',{style:'currency',currency:'USD'})}.`);
    }catch(error){
      setResult(error instanceof Error?error.message:'Test checkout failed.');
    }finally{setPending(false);}
  }
  return <div className="space-y-5">
    <form onSubmit={e=>{e.preventDefault();void run('start');}} className="space-y-3">
      <label className="block">Test size listing ID<input required className="mt-1 block w-full rounded border p-2" value={listingId} onChange={e=>setListingId(e.target.value)}/></label>
      <label className="block">Quantity<input required className="mt-1 block w-full rounded border p-2" type="number" min={1} max={10000} value={quantity} onChange={e=>setQuantity(e.target.valueAsNumber)}/></label>
      <button className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50" disabled={pending}>Start Stripe Sandbox Checkout</button>
    </form>
    <form onSubmit={e=>{e.preventDefault();void run('read');}} className="space-y-3">
      <label className="block">Test order ID<input required className="mt-1 block w-full rounded border p-2" value={orderId} onChange={e=>setOrderId(e.target.value)}/></label>
      <div className="flex flex-wrap gap-2">
        <button className="rounded border px-4 py-2 disabled:opacity-50" disabled={pending||!orderId}>Verify test order</button>
        <button className="rounded border px-4 py-2 disabled:opacity-50" disabled={pending||!orderId} type="button" onClick={()=>void run('expire')}>Expire unpaid test order</button>
      </div>
    </form>
    <p role="status">{result}</p>
  </div>;
}
