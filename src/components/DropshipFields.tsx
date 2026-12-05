'use client';

import {useState} from 'react';
import ListingVariantRows from './ListingVariantRows';

export function DropshipMargin({price,cost}:{price:string;cost:string}){
  const retail=Math.round(Number(price)*100);
  const wholesale=Math.round(Number(cost)*100);
  if(!price||!cost||retail<=0||wholesale<0||!Number.isFinite(retail)||!Number.isFinite(wholesale)){
    return <p className="muted text-sm">Enter the retail price and supplier cost to estimate your gross margin.</p>;
  }
  const profit=retail-wholesale;
  const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(profit/100);
  return <p className="muted text-sm">Estimated gross profit: <strong>{money}</strong> ({(profit/retail*100).toFixed(1)}% margin), before fees, shipping, taxes, and refunds.</p>;
}

export function DropshipFields({supplierCost,onCost}:{supplierCost:string;onCost:(value:string)=>void}){
  return <fieldset className="grid gap-3 rounded-xl border border-zinc-700 p-3 sm:grid-cols-2">
    <legend className="px-1 font-semibold">Supplier fulfillment</legend>
    <p className="muted text-sm sm:col-span-2">Use a supplier you can verify. Supplier name, link, SKU, and cost are private. Buyers see the estimated shipping timeframe.</p>
    <label>Supplier name<input name="supplier_name" required maxLength={160}/></label>
    <label>Supplier source URL (optional)<input name="supplier_url" type="url" placeholder="https://" maxLength={500}/></label>
    <label>Supplier SKU<input name="supplier_sku" required maxLength={100}/></label>
    <label>Supplier cost per pair (USD)<input name="supplier_cost" required type="number" min="0" max="10000" step="0.01"
      value={supplierCost} onChange={event=>onCost(event.currentTarget.value)}/></label>
    <label>Earliest shipping (days)<input name="shipping_min_days" required type="number" min="1" max="30" step="1"/></label>
    <label>Latest shipping (days)<input name="shipping_max_days" required type="number" min="1" max="30" step="1"/></label>
  </fieldset>;
}

export function OfficialPriceFields({defaultPrice,allowVariants=false}:{defaultPrice:string;allowVariants?:boolean}){
  const [price,setPrice]=useState(defaultPrice);
  const [dropship,setDropship]=useState(false);
  const [cost,setCost]=useState('');
  return <>
    <label>Retail selling price ($)<input name="price" required type="number" min={5} max={10000} step="0.01"
      value={price} onChange={event=>setPrice(event.currentTarget.value)}/></label>
    <label className="flex items-center gap-2"><input className="!w-auto" type="checkbox" name="dropship" checked={dropship}
      onChange={event=>setDropship(event.currentTarget.checked)}/> Dropship Item</label>
    {allowVariants&&!dropship&&<ListingVariantRows/>}
    {dropship&&<div className="space-y-3 sm:col-span-2">
      <DropshipFields supplierCost={cost} onCost={setCost}/>
      <DropshipMargin price={price} cost={cost}/>
    </div>}
  </>;
}
