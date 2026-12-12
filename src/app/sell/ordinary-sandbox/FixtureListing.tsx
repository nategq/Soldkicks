'use client';

import Image from 'next/image';
import {useEffect,useState,type FormEvent} from 'react';
import {boxes,colors} from '@/lib/market';

const base='/api/stripe/ordinary-seller-sandbox';
type Item={brand:string;model_name:string;price_cents:number;us_size:number;size_system:'US'|'EU';footwear_sizing:'mens'|'womens';condition:string;main_color:string;box_status:string;authenticity_attested:boolean;photos:string[]};
type Entry={id:string;revision:number;brand:string;model_name:string;price_cents:number;us_size:number;size_system:string;photo_count:number;fixture:Item;checkout_available:false};
const initial:Item={brand:'',model_name:'',price_cents:0,us_size:10,size_system:'US',footwear_sizing:'mens',condition:'Deadstock',main_color:'Black',box_status:'OG All',authenticity_attested:false,photos:[]};
const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});

export default function SandboxFixtureListing({editable}:{editable:boolean}){
 const [item,setItem]=useState(initial),[entry,setEntry]=useState<Entry|null>(null);
 const [status,setStatus]=useState('Checking your private test listing…');
 const [ready,setReady]=useState(false),[busy,setBusy]=useState(false);
 const displayFile=entry?.fixture?.photos[0]?.split('/').at(-1);
 const [file,setFile]=useState<File|null>(null),[slot,setSlot]=useState('1');
 useEffect(()=>{
  const controller=new AbortController();
  async function load(){
   try{
    const r=await fetch(base+'/publication',{signal:controller.signal,redirect:'error',cache:'no-store'});
    const data=await r.json();
    if(controller.signal.aborted)return;
    if(r.ok&&data.state==='sandbox_published'&&data.listing?.checkout_available===false&&data.listing.fixture){
     setEntry(data.listing);setItem(data.listing.fixture);setReady(true);setStatus('Private test listing is visible here.');
    }else if(r.ok&&data.state==='not_started'){
     setReady(true);setStatus('No test listing has been published.');
    }else if(data.state==='verification_required')setStatus('Complete your fixed-price Seller Sandbox verification first.');
    else setStatus('Private test listings are unavailable right now.');
   }catch{if(!controller.signal.aborted)setStatus('Private test listings are unavailable right now.');}
  }
  void load();return ()=>controller.abort();
 },[]);
 const set=<K extends keyof Item>(field:K,value:Item[K])=>setItem(current=>({...current,[field]:value}));
 async function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!ready||busy||!item.authenticity_attested||(!file&&!item.photos.length))return;
  setBusy(true);
  try{
   let photos=item.photos;
   if(file){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>1048576){setStatus('Use a JPEG, PNG, or WebP image up to 1 MB.');return;}
    setStatus('Uploading your private test photo…');
    const r=await fetch(base+'/photo?slot='+slot,{method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':file.type},body:file});
    const result=await r.json();
    if(r.status===409){setStatus('This photo slot is already used. Select a different slot.');return;}
    if(!r.ok||result.state!=='photo_uploaded'||typeof result.path!=='string'){setStatus('Could not save the test photo. No listing was published.');return;}
    photos=[result.path];setFile(null);setItem(current=>({...current,photos}));
   }
   const payload={...item,photos};
   const r=await fetch(base+'/publication',{method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(entry?{operation:'edit',id:entry.id,revision:entry.revision,item:payload}:payload)});
   const result=await r.json();
   if(r.ok&&result.state==='sandbox_published'&&result.listing?.checkout_available===false){
    setEntry(result.listing);setItem(result.listing.fixture??payload);setStatus('Saved. Your listing is visible only in this private test storefront.');
   }else setStatus(result.state==='fixture_conflict'?'This listing changed. Refresh to load its latest version.':'The test listing could not be saved. Check the photo, price and size.');
  }catch{setStatus('Could not confirm the save. Refresh before trying again.');}
  finally{setBusy(false);}
 }
 async function remove(){
  if(!entry||busy||!window.confirm('Remove this private test listing?'))return;
  setBusy(true);
  try{
   const r=await fetch(base+'/publication',{method:'POST',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({operation:'remove',id:entry.id,revision:entry.revision})});
   if(r.ok&&(await r.json()).state==='sandbox_removed'){setEntry(null);setStatus('Removed from your private test storefront.');}
   else setStatus('Removal was not confirmed. Refresh the listing before retrying.');
  }catch{setStatus('Removal was not confirmed. Refresh the listing before retrying.');}
  finally{setBusy(false);}
 }
 return <section className="panel space-y-3">
  <h2>{editable?'Private fixed-price test listing':'Private storefront listing'}</h2>
  <p role="status">{status}</p>
  {entry&&<article className="rounded border p-3">
    {displayFile&&/^photo-[1-8][.](jpg|png|webp)$/.test(displayFile)&&<Image unoptimized src={base+'/photo?file='+displayFile} alt={'Private test photo of '+entry.model_name} width={320} height={240} className="mb-2 h-auto max-w-full rounded object-contain"/>}
    <strong>{entry.brand} {entry.model_name}</strong><p>{entry.size_system} {entry.us_size} · {money.format(entry.price_cents/100)}</p>
    <p>{entry.photo_count} private photo{entry.photo_count===1?'':'s'} · Checkout off</p>
  </article>}
  {editable&&ready&&<form className="grid gap-3" onSubmit={submit}>
   <label>Brand<input required maxLength={64} value={item.brand} onChange={e=>set('brand',e.target.value)}/></label>
   <label>Model<input required maxLength={100} value={item.model_name} onChange={e=>set('model_name',e.target.value)}/></label>
   <label>Price (USD)<input required type="number" min="5" max="10000" step=".01" value={item.price_cents?item.price_cents/100:''} onChange={e=>set('price_cents',Math.round(Number(e.target.value)*100))}/></label>
   <div className="grid gap-3 sm:grid-cols-3">
    <label>Size system<select value={item.size_system} onChange={e=>set('size_system',e.target.value==='EU'?'EU':'US')}><option>US</option><option>EU</option></select></label>
    <label>Size<input required type="number" min={item.size_system==='US'?4:36} max={item.size_system==='US'?16:51} step=".5" value={item.us_size||''} onChange={e=>set('us_size',Number(e.target.value))}/></label>
    <label>Sizing<select value={item.footwear_sizing} onChange={e=>set('footwear_sizing',e.target.value==='womens'?'womens':'mens')}><option value="mens">Men’s</option><option value="womens">Women’s</option></select></label>
   </div>
   <div className="grid gap-3 sm:grid-cols-3">
    <label>Main color<select value={item.main_color} onChange={e=>set('main_color',e.target.value)}>{colors.map(v=><option key={v}>{v}</option>)}</select></label>
    <label>Condition<select value={item.condition} onChange={e=>set('condition',e.target.value)}><option>Deadstock</option><option>VNDS</option><option>Pre-Owned</option></select></label>
    <label>Box<select value={item.box_status} onChange={e=>set('box_status',e.target.value)}>{boxes.map(v=><option key={v}>{v}</option>)}</select></label>
   </div>
   <label>Cover photo<input type="file" accept="image/jpeg,image/png,image/webp" required={!item.photos.length} onChange={e=>setFile(e.target.files?.[0]??null)}/></label>
   {file&&<label>Private photo slot<select value={slot} onChange={e=>setSlot(e.target.value)}>{Array.from({length:8},(_,i)=><option key={i}>{i+1}</option>)}</select></label>}
   <label><input className="!w-auto" type="checkbox" required checked={item.authenticity_attested} onChange={e=>set('authenticity_attested',e.target.checked)}/> I attest this pair is authentic. This is a Sandbox fixture only.</label>
   <div className="flex flex-wrap gap-2"><button className="primary min-h-11" disabled={busy}>{entry?'Save test listing changes':'Publish private test listing'}</button>
   {entry&&<button className="min-h-11" type="button" disabled={busy} onClick={()=>void remove()}>Remove test listing</button>}</div>
  </form>}
 </section>;
}
