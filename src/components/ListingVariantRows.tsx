'use client';

import {useRef,useState} from 'react';
import {maxListingVariants} from '@/lib/listing-variant-input';

export default function ListingVariantRows({youthOnly=false,seller=false}:{youthOnly?:boolean;seller?:boolean}={}){
  const [rows,setRows]=useState<number[]>([]);
  const next=useRef(0);
  return <div className="space-y-2 sm:col-span-2">
    {seller&&<label>Available Quantity (first size)<input type="number" name="initial_variant_units" min={1} max={10000} defaultValue={1} required/></label>}
    {seller&&<p className="muted text-xs">Default is one pair. Quantity controls are available only in the isolated listing preview.</p>}
    {rows.length>0&&<>
      <p className="muted text-sm">Extra sizes share the photos, condition and description above. Use 0 for sizes not in stock.</p>
      {rows.map((row,index)=><fieldset key={row} className="grid min-w-0 grid-cols-2 gap-2 rounded-xl border border-zinc-700 p-2 sm:grid-cols-3">
        <legend className="px-1 text-sm font-semibold">Extra size {index+1}</legend>
        <label className="min-w-0">Footwear sizing<select className="w-full min-w-0" name="variant_footwear_sizing" defaultValue="">
          <option value="">Same as first size</option>{!youthOnly&&<><option value="mens">Men’s</option><option value="womens">Women’s</option></>}
        </select></label>
        <label className="min-w-0">Size system<select className="w-full min-w-0" name="variant_size_system" defaultValue="">
          <option value="">Same as first size</option><option value="US">US</option><option value="EU">EU</option>
        </select></label>
        <label className="min-w-0">Size<input className="w-full min-w-0" type="number" name="variant_size" min={4} max={51} step={.5} required/></label>
        <label className="min-w-0">Price ($)<input type="number" className="w-full min-w-0" name="variant_price" min={5} max={10000} step={.01} required/></label>
        <label className="min-w-0">Available Quantity<input type="number" className="w-full min-w-0" name="variant_units" min={0} max={10000} defaultValue={1} required/></label>
        <button type="button" className="col-span-full justify-self-start" aria-label={`Remove extra size ${index+1}`} onClick={()=>setRows(current=>current.filter(value=>value!==row))}>Remove size</button>
      </fieldset>)}
    </>}
    <button type="button" disabled={rows.length>=maxListingVariants-1} onClick={()=>{const key=next.current++;setRows(current=>[...current,key]);}}>+ Add another size</button>
  </div>;
}
