'use client';
import {useState,type FormEvent} from 'react';
import {listingPhotoCount} from '@/lib/listing-photos';
import {browserDb} from '@/lib/browser';
import {boxes,brands,conditions,send} from '@/lib/market';

const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};

export default function ListingForm({sellerId}:{sellerId:string}){
  const [files,setFiles]=useState<File[]>([]);
  const [mode,setMode]=useState('buy_now');
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [paths,setPaths]=useState<string[]>([]);
  function choose(values:FileList|null){
    const next=Array.from(values??[]);
    setPaths([]);
    if(next.length>listingPhotoCount.max||next.some(file=>!extensions[file.type]||file.size>8388608)){
      setFiles([]);
      setNote(`Choose up to ${listingPhotoCount.max} JPG, PNG, or WebP photos, each no larger than 8 MB.`);
      return;
    }
    setFiles(next);
    setNote('');
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(files.length<listingPhotoCount.min||files.length>listingPhotoCount.max){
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
        brand:text('brand'),model_name:text('model_name'),style_code_sku:text('sku'),us_size:Number(text('size')),
        condition:text('condition'),box_status:text('box'),listing_type:mode,price_cents:cents('price'),photos,
        ...(mode==='timed_auction'?{days:Number(text('days'))}:{}),
        ...(mode!=='buy_now'&&text('buy_now')?{buy_now_cents:cents('buy_now')}:{}),
      });
      window.location.assign(mode==='live_auction'?'/sell/studio':'/#sneaker-feed');
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  return <form onSubmit={submit} className="panel"><fieldset disabled={busy} className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
    <label>Brand<select name="brand">{brands.map(value=><option key={value}>{value}</option>)}</select></label>
    <label>Model name<input name="model_name" maxLength={100} required/></label>
    <label>Style code / SKU<input name="sku" maxLength={64} required/></label>
    <label>US size<input name="size" type="number" min=".5" max="30" step=".1" required/></label>
    <label>Condition<select name="condition">{conditions.map(value=><option key={value}>{value}</option>)}</select></label>
    <label>Box status<select name="box">{boxes.map(value=><option key={value}>{value}</option>)}</select></label>
    <label>Listing type<select value={mode} onChange={e=>setMode(e.target.value)}><option value="buy_now">Fixed price</option><option value="timed_auction">Timed auction</option><option value="live_auction">Queue for live</option></select></label>
    <label>{mode==='buy_now'?'Price':'Opening bid'} (USD)<input name="price" required type="number" min="5" max="10000" step=".01"/></label>
    {mode==='timed_auction'&&<label>Duration<select name="days"><option value="1">24 hours</option><option value="3">3 days</option><option value="7">7 days</option></select></label>}
    {mode!=='buy_now'&&<label>Optional Buy Now price (USD)<input name="buy_now" type="number" min="5" max="10000" step=".01"/></label>}
    <label className="rounded-xl border border-dashed border-zinc-600 p-4 sm:col-span-2" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)choose(e.dataTransfer.files);}}>
      Drop {listingPhotoCount.min}–{listingPhotoCount.max} sneaker photos here, or select files
      <input className="min-w-0" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e=>choose(e.target.files)}/>
      <span className="muted">{files.length} selected</span>
    </label>
    <button className="primary sm:col-span-2">{busy?'Uploading…':mode==='live_auction'?'Queue sneakers':'Publish listing'}</button>
    <p role="status" className="wrap-break-word sm:col-span-2">{note}</p>
  </fieldset></form>;
}
