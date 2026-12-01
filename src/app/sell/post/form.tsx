'use client';
import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import {listingPhotoCount} from '@/lib/listing-photos';
import {browserDb} from '@/lib/browser';
import {boxLabels,boxes,brands,colors,conditionLabels,conditions,send,sizeRanges,sizeSystems,type SizeSystem} from '@/lib/market';

const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};

export default function ListingForm({sellerId}:{sellerId:string}){
  const router=useRouter();
  const [library,setLibrary]=useState<{path:string;url:string}[]>([]);
  const [selected,setSelected]=useState<string[]>([]);
  const [files,setFiles]=useState<File[]>([]);
  const [brand,setBrand]=useState('');
  const [sizeSystem,setSizeSystem]=useState<SizeSystem>('US');
  const {min,max}=sizeRanges[sizeSystem];
  const sizes=Array.from({length:(max-min)*2+1},(_,index)=>min+index*.5);
  const [destination,setDestination]=useState('marketplace');
  const [marketMode,setMarketMode]=useState('buy_now');
  const mode=destination==='live'?'live_auction':marketMode;
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [paths,setPaths]=useState<string[]>([]);
  async function loadLibrary(){try{const response=await fetch('/api/photos');const data=await response.json();if(!response.ok)throw new Error(data.error||'Unable to load photos');setLibrary(Array.isArray(data)?data:data.data??[]);}catch(error){setNote((error as Error).message);}}
  function choose(values:FileList|null){
    const next=Array.from(values??[]);
    setPaths([]);
    if(next.length+selected.length>listingPhotoCount.max||next.some(file=>!extensions[file.type]||file.size>8388608)){
      setFiles([]);
      setNote(`Choose up to ${listingPhotoCount.max} JPG, PNG, or WebP photos, each no larger than 8 MB.`);
      return;
    }
    setFiles(next);
    setNote('');
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(files.length+selected.length<listingPhotoCount.min||files.length+selected.length>listingPhotoCount.max){
      setNote(`Choose ${listingPhotoCount.min}–${listingPhotoCount.max} photos.`);
      return;
    }
    const form=new FormData(event.currentTarget);
    const text=(key:string)=>String(form.get(key)??'');
    const cents=(key:string)=>Math.round(Number(text(key))*100);
    setBusy(true);
    setNote('');
    try{
      const photos=[...paths];
      const storage=browserDb().storage.from('sneaker-photos');
      for(const file of files.slice(photos.length)){
        const path=sellerId+'/'+crypto.randomUUID()+'.'+extensions[file.type];
        const {error}=await storage.upload(path,file,{contentType:file.type,upsert:false});
        if(error) throw error;
        photos.push(path);
        setPaths([...photos]);
      }
      await send('listings',{
        brand:brand==='Other Sneaker'?text('custom_brand'):brand,
        model_name:text('model_name'),style_code_sku:text('sku'),
        size_system:sizeSystem,us_size:Number(text('size')),main_color:text('color'),
        condition:text('condition'),box_status:text('box'),listing_type:mode,price_cents:mode==='live_auction'?undefined:cents('price'),description:text('description'),photos:[...selected,...photos],
        ...(mode==='timed_auction'?{days:Number(text('days'))}:{}),
        ...(mode==='timed_auction'&&text('buy_now')?{buy_now_cents:cents('buy_now')}:{}),
      });
      router.push(mode==='live_auction'?'/sell/studio':'/#sneaker-feed');
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  return <form onSubmit={submit} className="panel"><fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
    <label>Brand<select value={brand} onChange={e=>setBrand(e.target.value)} required>
      <option value="">Select brand</option>
      {brands.map(value=><option key={value}>{value}</option>)}
    </select></label>
    {brand==='Other Sneaker'&&<label>Brand name<input name="custom_brand" maxLength={64} required pattern={'.*\\S.*'}/></label>}
    <div className="sm:col-span-2">
      <div className="mb-2 flex gap-2" role="group" aria-label="Sizing system">
        {sizeSystems.map(system=><button type="button" key={system} aria-pressed={sizeSystem===system}
          className={sizeSystem===system?'primary':''} onClick={()=>setSizeSystem(system)}>{system}</button>)}
      </div>
      <label>{sizeSystem} size<select key={sizeSystem} name="size" defaultValue="" required>
        <option value="">Select size</option>
        {sizes.map(size=><option key={size} value={size}>{size}</option>)}
      </select></label>
    </div>
    <label>Main Color<select name="color" defaultValue="" required>
      <option value="">Select color</option>
      {colors.map(color=><option key={color}>{color}</option>)}
    </select></label>
    <label>Model name (optional)<input name="model_name" maxLength={100}/></label>
    <label>Style code / SKU (optional)<input name="sku" maxLength={64}/></label>
    <label>Condition (optional)<select name="condition">{conditions.map(value=><option key={value} value={value}>{conditionLabels[value]}</option>)}</select></label>
    <label>Box status (optional)<select name="box">{boxes.map(value=><option key={value} value={value}>{boxLabels[value]}</option>)}</select></label>
    <fieldset className="grid gap-2 sm:col-span-2">
      <legend className="font-bold">Where will this sneaker be sold?</legend>
      <label><input className="!inline-block !w-auto" type="radio" name="destination" checked={destination==='marketplace'} onChange={()=>setDestination('marketplace')}/> Marketplace Listing (Shown on Homepage)</label>
      <label><input className="!inline-block !w-auto" type="radio" name="destination" checked={destination==='live'} onChange={()=>setDestination('live')}/> Live Stream Only (Exclusive to Live Room)</label>
    </fieldset>
    {destination==='marketplace'?<>
      <label>Marketplace format<select value={marketMode} onChange={e=>setMarketMode(e.target.value)}><option value="buy_now">Fixed Price (Buy Now)</option><option value="timed_auction">Timed Auction</option></select></label>
      <label>{mode==='buy_now'?'Price':'Opening bid'} (USD)<input name="price" required type="number" min="5" max="10000" step=".01"/></label>
    </>:<p className="muted sm:col-span-2">Set the starting price and duration in Seller Studio when you start the flash bid.</p>}
    {mode==='timed_auction'&&<label>Duration<select name="days"><option value="1">24 hours</option><option value="3">3 days</option><option value="7">7 days</option></select></label>}
    {mode==='timed_auction'&&<label>Optional Buy Now price (USD)<input name="buy_now" type="number" min="5" max="10000" step=".01"/></label>}
    <label className="sm:col-span-2">Description / Notes (Optional)<textarea className="w-full" name="description" maxLength={2000} rows={3}/></label>
    <label className="rounded-xl border border-dashed border-zinc-600 p-4 sm:col-span-2" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)choose(e.dataTransfer.files);}}>
      Drop {listingPhotoCount.min}–{listingPhotoCount.max} sneaker photos here, or select files
      <input className="min-w-0" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e=>choose(e.target.files)}/>
      <span className="muted">{files.length} selected</span>
    </label>
    <section className="sm:col-span-2 space-y-2"><h2>My Photo Library</h2><button type="button" onClick={loadLibrary}>Select from Previous Photos</button><p>{selected.length+files.length} of 8 photos selected</p><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{library.map(photo=><label key={photo.path} className="min-w-0"><span className="block aspect-square rounded bg-cover bg-center" style={{backgroundImage:'url("'+photo.url+'")'}}/><input type="checkbox" checked={selected.includes(photo.path)} disabled={!selected.includes(photo.path)&&selected.length+files.length>=listingPhotoCount.max} onChange={e=>setSelected(old=>e.target.checked?[...old,photo.path]:old.filter(p=>p!==photo.path))}/> Reuse photo</label>)}</div></section>
    <button className="primary sm:col-span-2">{busy?'Uploading…':mode==='live_auction'?'Queue sneakers':'Publish listing'}</button>
    <p role="status" className="wrap-break-word sm:col-span-2">{note}</p>
  </fieldset></form>;
}
