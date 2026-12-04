'use client';

import {useRef,useState} from 'react';
import {maxListingVariants} from '@/lib/listing-variant-input';

export default function ListingVariantRows({sizes}:{sizes?:readonly number[]}){
  const [rows,setRows]=useState<number[]>([]);
  const next=useRef(0);
  return <div className="space-y-2 sm:col-span-2">
    {rows.length>0&&<>
      <p className="muted text-sm">Extra sizes share the photos, condition and description above. Use 0 for sizes not in stock.</p>
      {rows.map((row,index)=><fieldset key={row} className="grid min-w-0 grid-cols-3 gap-2 rounded-xl border border-zinc-700 p-2">
        <legend className="px-1 text-sm font-semibold">Extra size {index+1}</legend>
        <label className="min-w-0">Size{sizes?<select name="variant_size" defaultValue="" required>
          <option value="">Choose</option>{sizes.map(size=><option value={size} key={size}>{size}</option>)}
        </select>:<input type="number" name="variant_size" min={4} max={51} step={.5} required/>}</label>
        <label className="min-w-0">Price ($)<input type="number" name="variant_price" min={5} max={10000} step={.01} required/></label>
        <label className="min-w-0">Quantity<input type="number" name="variant_units" min={0} max={10000} defaultValue={1} required/></label>
        <button type="button" className="col-span-3 justify-self-start" aria-label={`Remove extra size ${index+1}`} onClick={()=>setRows(current=>current.filter(value=>value!==row))}>Remove size</button>
      </fieldset>)}
    </>}
    <button type="button" disabled={rows.length>=maxListingVariants-1} onClick={()=>{const key=next.current++;setRows(current=>[...current,key]);}}>+ Add another size</button>
  </div>;
}
