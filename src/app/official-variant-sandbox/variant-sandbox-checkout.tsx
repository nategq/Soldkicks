'use client';

import {useState} from 'react';

export type QaSizeOption={id:string;name:string;size:number;sizeSystem:string;priceCents:number;quantity:number};
const money=(cents:number)=>(cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
export function VariantSandboxCheckout({initialOrder,options}:{initialOrder:string;options:QaSizeOption[]}){
  const [listingId,setListingId]=useState(options[0]?.id??'');
  const selected=options.find(item=>item.id===listingId);
  const max=selected?Math.min(selected.quantity,Math.floor(1_000_000/selected.priceCents)):1;
  const [quantity,setQuantity]=useState(Math.min(max,2));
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
    {options.length>0?<form onSubmit={e=>{e.preventDefault();void run('start');}} className="space-y-3">
      <label className="block">Test size<select required className="mt-1 block w-full rounded border p-2" value={listingId} onChange={event=>{
        setListingId(event.target.value);
        setQuantity(1);
      }}>{options.map(option=><option key={option.id} value={option.id}>{option.name} · {option.sizeSystem} {option.size} · {money(option.priceCents)} · {option.quantity} available</option>)}</select></label>
      <label className="block">Quantity<input required className="mt-1 block w-full rounded border p-2" type="number" min={1} max={max} value={quantity} onChange={e=>setQuantity(e.target.valueAsNumber)}/></label>
      {selected&&Number.isSafeInteger(quantity)&&quantity>0&&<p>Test order total: <strong>{money(selected.priceCents*quantity)}</strong></p>}
      <button className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50" disabled={pending||!selected||!Number.isSafeInteger(quantity)||quantity<1||quantity>max}>Start Stripe Sandbox Checkout</button>
    </form>:<p>There are no in-stock Sandbox test sizes available.</p>}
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
