'use client';
import {useRef,useState} from 'react';
import Link from 'next/link';
import {colors,conditions,conditionLabels,sizeRanges,sizeSystems} from '@/lib/market';
import {listingDetails} from '@/lib/listing-input';
import {listingPhotoCount} from '@/lib/listing-photos';
import {listingCheck,listingCheckImageTypes} from '@/lib/listing-check';

export default function ListingCheck(){
  const fields=useRef<HTMLDivElement>(null);
  const [result,setResult]=useState<ReturnType<typeof listingCheck>|null>(null);
  function run(){
    const container=fields.current;
    if(!container)return;
    const value=(key:string)=>container.querySelector<HTMLInputElement|HTMLSelectElement>('[name="'+key+'"]')?.value??'';
    const files=container.querySelector<HTMLInputElement>('input[name="photos"]')?.files;
    const photos=Array.from(files??[],file=>({type:file.type,size:file.size}));
    setResult(listingCheck({brand:value('brand'),size:value('size'),sizeSystem:value('sizeSystem'),color:value('color'),
      condition:value('condition'),price:value('price'),authentic:container.querySelector<HTMLInputElement>('input[name="authentic"]')?.checked===true,photos},{
      brand:brand=>listingDetails.shape.brand.safeParse(brand).success,
      price:cents=>listingDetails.shape.price_cents.safeParse(cents).success,
      sizeBounds:system=>system==='US'||system==='EU'?sizeRanges[system]:undefined,
      colors,conditions,minPhotos:listingPhotoCount.min,maxPhotos:listingPhotoCount.max,
    }));
  }
  return <details id="listing-check" className="panel space-y-3">
    <summary className="min-h-11 cursor-pointer font-semibold">Listing Check</summary>
    <p className="muted text-sm">Check a fixed-price sneaker before posting. Nothing is uploaded, saved, edited, or published.</p>
    <div ref={fields} onChange={()=>{if(result)setResult(null);}} className="space-y-3">
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1">Brand<input name="brand" maxLength={64} className="min-w-0 w-full" placeholder="e.g. Nike"/></label>
        <div className="grid min-w-0 grid-cols-2 gap-2">
          <label className="grid min-w-0 gap-1">Size system<select name="sizeSystem" className="min-w-0 w-full">{sizeSystems.map(system=><option key={system}>{system}</option>)}</select></label>
          <label className="grid min-w-0 gap-1">Size<input name="size" inputMode="decimal" className="min-w-0 w-full" placeholder="e.g. 10.5"/></label>
        </div>
        <label className="grid min-w-0 gap-1">Main color<select name="color" defaultValue="" className="min-w-0 w-full"><option value="">Choose color</option>{colors.map(color=><option key={color}>{color}</option>)}</select></label>
        <label className="grid min-w-0 gap-1">Condition<select name="condition" defaultValue="" className="min-w-0 w-full"><option value="">Choose condition</option>{conditions.filter(x=>x!=='Not specified').map(condition=><option key={condition} value={condition}>{conditionLabels[condition]}</option>)}</select></label>
        <label className="grid min-w-0 gap-1">Fixed price (USD)<input name="price" inputMode="decimal" className="min-w-0 w-full" placeholder="e.g. 95.00"/></label>
        <label className="grid min-w-0 gap-1">Listing photos<input name="photos" type="file" multiple accept={listingCheckImageTypes.join(',')} className="min-w-0 w-full"/></label>
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" name="authentic"/>I confirm the pair is authentic.</label>
      <button className="button min-h-11" type="button" onClick={run}>Check listing</button>
    </div>
    {result&&<section aria-label="Listing Check results" aria-live="polite" className="space-y-2">
      <p className="font-semibold">{result.every(row=>row.pass)?'Basic checks passed. Review the listing form before posting.':'A few items need attention.'}</p>
      <ul className="space-y-1 text-sm">{result.map(row=><li key={row.label}><strong>{row.label}:</strong> {row.pass?'Ready':row.hint}</li>)}</ul>
      <Link href="/sell/post" className="button min-h-11">Open the listing form</Link>
    </section>}
  </details>;
}
