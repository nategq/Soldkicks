'use client';

import { quoteSellerFees } from '@/lib/seller-fees';
import {useState,type FormEvent} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {dollars,send} from '@/lib/market';

type Scope='official'|'seller';
type Provider='csv'|'printful'|'cj'|'webhook';
type Connection={id:string;name:string;provider:Provider;scope:Scope;shared:boolean;owned?:boolean;official_supplier_id?:string|null};
type Item={id:string;connection_id:string;title:string;category:'sneakers'|'streetwear';brand:string;sku:string;size:string;photos:string[];cost_cents:number;retail_cents:number;shipping_cents:number;shipping_min_days:number;shipping_max_days:number;stock?:number|null;listing_id:string|null};
const providerLabels:Record<Provider,string>={csv:'CSV file',printful:'Printful',cj:'CJdropshipping',webhook:'Custom JSON webhook'};
const csvHeader='title,category,brand,sku,size,photos,cost,retail,shipping,shipping_min_days,shipping_max_days,stock';

function text(data:FormData,name:string){return String(data.get(name)??'').trim();}
function message(error:unknown){return error instanceof Error?error.message:'SoldKicks could not complete the request.';}
function cents(value:string){return /^\d{1,5}(?:\.\d{1,2})?$/.test(value)?Math.round(Number(value)*100):null;}

function ImportCard({scope,item,supplier,canImport}:{scope:Scope;item:Item;supplier?:string;canImport:boolean}){
  const router=useRouter();
  const [price,setPrice]=useState((item.retail_cents/100).toFixed(2));
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  const [published,setPublished]=useState(item.listing_id);
  const retail=cents(price);
  const quote=retail===null?null:quoteSellerFees(retail,scope==='official');
  const profit=retail===null||quote===null?null:retail-quote.platformFeeCents-quote.estimatedProcessingCents-item.cost_cents-item.shipping_cents;

  async function publish(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!canImport||retail===null||busy||published)return;
    const data=new FormData(event.currentTarget);
    setBusy(true);setStatus('');
    try{
      const result=await send('supplier-hub/import',{scope,itemId:item.id,priceCents:retail,
        stock:scope==='official'?Number(text(data,'stock')):1,photoRights:data.get('photoRights')==='on'});
      setPublished(result.listingId);
      setStatus('Listing published.');
      router.refresh();
    }catch(error){setStatus(message(error));}
    finally{setBusy(false);}
  }

  return <article className="panel min-w-0 space-y-3">
    {item.photos[0]&&<Image unoptimized referrerPolicy="no-referrer" src={item.photos[0]} alt={item.title} width={360} height={230} className="h-36 w-full rounded-lg object-contain bg-zinc-950" loading="lazy"/>}
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-semibold uppercase text-[#F58426]">{item.category} · {supplier??'Supplier'}</p>
      <h3 className="break-words font-bold">{item.title}</h3>
      <p className="muted break-all text-sm">{item.brand} · Size {item.size} · SKU {item.sku}</p>
      <p className="muted text-sm">Wholesale {dollars(item.cost_cents)} · Supplier shipping {dollars(item.shipping_cents)}</p>
      <p className="muted text-sm">Suggested retail {dollars(item.retail_cents)} · Ships in {item.shipping_min_days}–{item.shipping_max_days} days</p>
    </div>
    {published?<Link className="button" href={'/marketplace?listing='+encodeURIComponent(published)}>View imported listing</Link>:
      <form onSubmit={publish} className="space-y-3">
        <label>Listing price ($)<input inputMode="decimal" name="price" required value={price} onChange={e=>setPrice(e.target.value)}/></label>
        {scope==='official'&&<label>Available units<input name="stock" type="number" required min="1" max={item.stock??10000} defaultValue="1"/></label>}
        {item.stock===0&&<p role="status" className="text-sm text-orange-300">Supplier reports no stock for this variant.</p>}
        <div className="rounded-lg border border-[#103e64] bg-[#081c31] p-3 text-sm">
          <p>SoldKicks marketplace fee {scope==='official'?'(Official: 0%)':'(5.9%)'}: {quote===null?'—':dollars(quote.platformFeeCents)}</p>
          <p>Estimated standard U.S. card processing (2.9% + $0.30): {quote===null?'—':dollars(quote.estimatedProcessingCents)}</p>
          <p className={profit!==null&&profit<0?'font-semibold text-orange-300':'font-semibold'}>Estimated margin after listed costs: {profit===null?'—':dollars(profit)}
            {profit!==null&&retail? ' ('+(100*profit/retail).toFixed(1)+'%)':''}</p>
          <p className="muted text-xs">Actual processing fees may vary. Excludes tax, returns and other costs. Profit is not guaranteed.</p>
        </div>
        <label className="flex items-start gap-2"><input className="mt-1 w-auto" name="photoRights" type="checkbox" required/>I’ve verified stock and authenticity and have permission to sell this item and use these photos.</label>
        <button type="submit" className="primary min-h-11 w-full" disabled={!canImport||busy||retail===null||retail<500||retail>1000000||item.stock===0}>{busy?'Importing…':'Import & publish'}</button>
      </form>}
    {status&&<p role="status" className="break-words text-sm">{status}</p>}
  </article>;
}

export default function SupplierHubPanel({scope,connections,items,officialSuppliers=[],canImport=true}:{scope:Scope;connections:Connection[];items:Item[];officialSuppliers?:{id:string;name:string}[];canImport?:boolean}){
  const router=useRouter();
  const [provider,setProvider]=useState<Provider>('csv');
  const [busy,setBusy]=useState(false);
  const [shareBusy,setShareBusy]=useState('');
  const [notice,setNotice]=useState('');
  const [webhook,setWebhook]=useState('');
  const [filter,setFilter]=useState('');
  const [connectionFilter,setConnectionFilter]=useState('');
  const filtered=items.filter(item=>(!connectionFilter||item.connection_id===connectionFilter)&&
    [item.title,item.sku,item.brand,item.size,item.category].some(value=>value.toLowerCase().includes(filter.trim().toLowerCase())));

  async function connect(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=event.currentTarget;
    const data=new FormData(form);
    setBusy(true);setNotice('');setWebhook('');
    try{
      const csv=data.get('file');
      if(csv instanceof File&&csv.size>175_000)throw new Error('Use a CSV under 175 KB.');
      const body={scope,provider,name:text(data,'name'),officialSupplierId:text(data,'sourceSupplier'),
        ...(provider==='csv'?{csv:csv instanceof File&&csv.size?await csv.text():text(data,'csv')}:{}) ,
        ...(provider==='printful'||provider==='cj'?{token:text(data,'token'),sourceId:text(data,'sourceId'),
          category:text(data,'category'),
          ...(text(data,'storeId')?{storeId:text(data,'storeId')}:{}),
          ...(text(data,'sizeSystem')?{sizeSystem:text(data,'sizeSystem')}:{}),
          shippingCents:cents(text(data,'shipping'))??-1,
          shipMin:Number(text(data,'shipMin')),shipMax:Number(text(data,'shipMax'))}:{})};
      const result=await send('supplier-hub/catalog',body);
      if(result.webhookToken)setWebhook(result.webhookToken);
      setNotice(provider==='webhook'?'Webhook created. Copy the token now.':`${result.imported} catalog variants ready to review.`);
      form.reset();setProvider('csv');router.refresh();
    }catch(error){setNotice(message(error));}
    finally{setBusy(false);}
  }

  async function changeSharing(event:FormEvent<HTMLFormElement>,connection:Connection){
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    setShareBusy(connection.id);setNotice('');
    try{
      const shared=!connection.shared;
      await send('supplier-hub/catalog',{scope,action:'share',connectionId:connection.id,shared,
        ...(shared?{officialSupplierId:text(data,'supplier')}:{})});
      setNotice(shared?'Approved catalog shared with signed-in sellers.':'Catalog is now private.');
      router.refresh();
    }catch(error){setNotice(message(error));}
    finally{setShareBusy('');}
  }

  return <>
    <section className="panel space-y-3">
      <h2>Connect a supplier catalog</h2>
      <p className="muted text-sm">Only sources verified for authenticity, domestic U.S. fulfillment, seller eligibility, and catalog rights can connect. Connecting a feed does not publish anything or send buyer details.</p>
      {scope==='official'&&officialSuppliers.length>0?<form className="grid gap-3 sm:grid-cols-2" onSubmit={connect}>
        <label>Verified supplier<select name="sourceSupplier" required defaultValue=""><option value="" disabled>Choose a verified source</option>{officialSuppliers.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
        <label>Supplier name<input name="name" required maxLength={100}/></label>
        <label>Source<select name="provider" value={provider} onChange={e=>setProvider(e.target.value as Provider)}>
          {Object.entries(providerLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
        </select></label>
        {provider==='csv'&&<>
          <label>Upload supplier CSV<input name="file" type="file" accept=".csv,text/csv"/></label>
          <label>Or paste CSV<textarea name="csv" rows={3} placeholder={csvHeader}/></label>
          <p className="muted break-all text-xs sm:col-span-2">CSV columns: {csvHeader}. Stock is optional. Use dollar amounts, US or EU shoe sizes, and separate HTTPS photo URLs with |. <a className="underline" href="/supplier-catalog-template.csv" download>Download the CSV template</a>.</p>
        </>}
        {provider==='webhook'&&<p className="muted text-sm sm:col-span-2">Creates a private catalog endpoint. Your supplier sends normalized product variants and uses the token shown after creation.</p>}
        {(provider==='printful'||provider==='cj')&&<>
          <label>{provider==='printful'?'Printful API token':'CJ access token'}<input type="password" name="token" required autoComplete="off"/></label>
          <label>{provider==='printful'?'Printful synced product ID':'CJ product ID'}<input name="sourceId" required maxLength={100}/></label>
          {provider==='printful'&&<label>Printful store ID (optional)<input name="storeId" inputMode="numeric"/></label>}
          <label>Numeric shoe sizing (if needed)<select name="sizeSystem" defaultValue=""><option value="">Already labeled or not sneakers</option><option value="US">US</option><option value="EU">EU</option></select></label>
          <label>Category<select key={provider} name="category" defaultValue={provider==='printful'?'streetwear':'sneakers'}><option value="sneakers">Sneakers</option><option value="streetwear">Streetwear</option></select></label>
          <label>Supplier shipping cost per unit ($)<input name="shipping" inputMode="decimal" required placeholder="0.00"/></label>
          <label>Ships in at least (days)<input type="number" min="1" max="30" name="shipMin" required/></label>
          <label>Ships in at most (days)<input type="number" min="1" max="30" name="shipMax" required/></label>
          <p className="muted text-xs sm:col-span-2">Supplier credentials are used for this lookup only, not saved or shared.</p>
        </>}
        <button className="primary min-h-11 justify-self-start" type="submit" disabled={busy}>{busy?'Loading catalog…':provider==='webhook'?'Create catalog webhook':'Load catalog'}</button>
      </form>:<p className="muted text-sm">{scope==='official'?'No supplier has current verification. In-hand listings are unaffected.':'Sellers can import from verified catalogs shared by SoldKicks.'}</p>}
      {notice&&<p role="status" className="break-words text-sm">{notice}</p>}
      {webhook&&<div className="space-y-2 rounded-lg border border-[#006BB6] p-3 text-sm">
        <p>Catalog endpoint: <code className="break-all">{typeof window!=='undefined'?window.location.origin:''}/api/supplier-hub/feed</code></p>
        <label>Private Bearer token (shown once)<input value={webhook} readOnly autoComplete="off" onFocus={e=>e.currentTarget.select()}/></label>
        <button type="button" onClick={()=>setWebhook('')}>Hide token</button>
      </div>}
    </section>
    <section className="panel space-y-3">
      <h2>Approved &amp; connected catalogs</h2>
      {!connections.length&&<p className="muted text-sm">No verified supplier catalogs are available yet.</p>}
      <ul className="divide-y divide-zinc-800">{connections.map(connection=><li key={connection.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="min-w-0 break-words">{connection.name} <small className="muted">· {providerLabels[connection.provider]} · {connection.shared?'Approved shared catalog':'Private catalog'}</small></span>
        {scope==='official'&&connection.owned!==false&&<form onSubmit={event=>changeSharing(event,connection)} className="flex max-w-full flex-wrap items-end gap-2">
          {!connection.shared&&officialSuppliers.length>0&&<label className="min-w-0">Approved supplier<select name="supplier" required defaultValue=""><option value="" disabled>Choose supplier</option>
            {officialSuppliers.map(supplier=><option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>}
          {(connection.shared||officialSuppliers.length>0)&&<button type="submit" disabled={shareBusy===connection.id}>{connection.shared?'Make private':'Share approved catalog'}</button>}
        </form>}
      </li>)}</ul>
      {scope==='official'&&!officialSuppliers.length&&<p className="muted text-sm">To share a catalog, first add an approved supplier in <Link className="underline" href="/admin/official-drops?view=suppliers">Official Drops → Suppliers</Link>.</p>}
    </section>
    <section className="space-y-4">
      <h2>Catalog products</h2>
      {scope==='seller'&&!canImport&&<p className="panel">You can browse now. <Link className="underline" href="/profile?view=seller">Finish seller verification</Link> before publishing catalog items.</p>}
      {items.length>0&&<div className="grid gap-2 sm:grid-cols-2">
        <label>Search catalog<input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Title, brand, size or SKU"/></label>
        <label>Supplier<select value={connectionFilter} onChange={e=>setConnectionFilter(e.target.value)}><option value="">All suppliers</option>
          {connections.map(connection=><option key={connection.id} value={connection.id}>{connection.name}</option>)}</select></label>
      </div>}
      {!filtered.length&&<p className="panel muted">No matching catalog products.</p>}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">{filtered.map(item=><ImportCard key={item.id} scope={scope} item={item} canImport={canImport} supplier={connections.find(c=>c.id===item.connection_id)?.name}/>)}</div>
    </section>
  </>;
}
