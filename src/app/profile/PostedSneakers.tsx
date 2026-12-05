'use client';

import LocalizedFootwear from '@/components/LocalizedFootwear';
import {useRef,useState,type FormEvent} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {boxLabels,boxes,colors,conditionLabels,conditions,dollars,listingSize,send,sizeSystems} from '@/lib/market';
import type {ManagedListing} from '@/lib/studio-inventory';
import FootwearSizingField from '@/components/FootwearSizingField';
import {footwearSizingLabels} from '@/lib/footwear-sizing';
import {useClock} from '@/components/ListingCard';
import StorefrontSellerSettlement from './StorefrontSellerSettlement';
import StorefrontBidSettings,{type EndStorefrontBidResult} from './StorefrontBidSettings';

const modes={buy_now:'Fixed price',timed_auction:'Timed auction',live_auction:'Queue for live'};

export default function PostedSneakers({listings,suppressedIds=[],variantsEnabled=false}:{listings:ManagedListing[];suppressedIds?:string[];variantsEnabled?:boolean}){
  const now=useClock();
  const suppressed=new Set(suppressedIds);
  const relisted=new Set(listings.map(item=>item.storefront_relisted_from).filter(Boolean));
  return <section id="posted-sneakers" className="panel space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>My Posted Sneakers</h2>
      <Link href="/sell/post" className="button">Post sneakers</Link>
    </div>
    {listings.length===0&&<p className="muted">No sneakers posted yet.</p>}
    <ul className="divide-y divide-zinc-800">
      {listings.map(item=><PostedSneaker key={item.id} item={item} now={now} variantsEnabled={variantsEnabled} suppressed={suppressed.has(item.id)} relisted={relisted.has(item.id)}/>)}
    </ul>
  </section>;
}

function PostedSneaker({item,now,relisted,suppressed,variantsEnabled}:{item:ManagedListing;now:number|null;relisted:boolean;suppressed:boolean;variantsEnabled:boolean}){
  const router=useRouter();
  const [editing,setEditing]=useState(false);
  const [editingStock,setEditingStock]=useState(false);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [deleted,setDeleted]=useState(false);
  const [endedEarly,setEndedEarly]=useState(false);
  const noteRef=useRef<HTMLParagraphElement>(null);

  const duration=item.storefront_duration_seconds;
  const managed=item.listing_type==='timed_auction'&&duration!=null;
  const closed=managed&&(suppressed||(now!==null&&Boolean(item.ends_at&&Date.parse(item.ends_at)<=now)));
  const scheduled=managed&&!suppressed&&now!==null&&Boolean(item.storefront_starts_at&&Date.parse(item.storefront_starts_at)>now);
  const hasStock=Boolean(item.listing_group_id)&&item.variant_quantity!=null;
  const label=hasStock&&item.variant_quantity===0&&item.status==='queued'?'Out of stock':suppressed?'Scheduled start canceled':closed||endedEarly?'Closed':scheduled?'Scheduled':managed?'Open for Bids':item.status;
  const showBidSettings=managed&&item.status==='active'&&now!==null&&!closed&&!endedEarly;

  function ended(result:EndStorefrontBidResult){
    setEndedEarly(true);
    setNote(result.alreadyClosed?'This bid was already closed.':result.settlement==='no_bids'
      ?'Bid ended with no bids.'
      :result.settlement==='sandbox_queued'?'Bid ended. The winning test payment is queued in Stripe Sandbox.'
      :'Bid ended. No real payment was collected.');
    router.refresh();
    requestAnimationFrame(()=>noteRef.current?.focus({preventScroll:true}));
  }

  async function relist(){
    if(duration==null||!closed||relisted||busy)return;
    if(!window.confirm('Relist this sneaker now for the same duration? The previous bids stay closed.'))return;
    setBusy(true);setNote('');
    try{
      await send('listings/relist',{id:item.id,durationSeconds:duration});
      setNote('Relisted as a new Preview auction.');
      router.refresh();
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const text=(field:string)=>String(form.get(field)??'');
    setBusy(true);
    setNote('');
    try{
      await send('listings',{
        id:item.id,brand:text('brand'),main_color:text('main_color')||null,
        size_system:text('size_system'),us_size:Number(text('size')),
        ...(form.has('footwear_sizing')&&text('footwear_sizing')?{footwear_sizing:text('footwear_sizing')}:{}),
        condition:text('condition'),box_status:text('box_status'),
        price_cents:Math.round(Number(text('price'))*100),listing_type:text('listing_type'),
        description:text('description'),
      },'PATCH');
      setEditing(false);
      setNote('Listing saved.');
      router.refresh();
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }

  async function saveStock(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!hasStock||!variantsEnabled||busy)return;
    const value=new FormData(event.currentTarget).get('quantity');
    if(typeof value!=='string'||!/^\d{1,5}$/.test(value)||Number(value)>10000){
      setNote('Enter a whole quantity from 0 to 10,000.');
      return;
    }
    setBusy(true);setNote('');
    try{
      await send('listings',{id:item.id,available_units:Number(value)},'PUT');
      setEditingStock(false);
      setNote('Size inventory saved.');
      router.refresh();
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }

  async function remove(){
    if(!window.confirm('Permanently delete this sneaker listing?')) return;
    setBusy(true);
    setNote('');
    try{
      await send('listings',{id:item.id},'DELETE');
      setDeleted(true);
      router.refresh();
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }

  if(deleted) return null;
  return <li className="space-y-3 py-3">
    <div className="flex flex-wrap items-center gap-3">
      {item.photo_urls[0]&&<Image unoptimized width={64} height={64} src={item.photo_urls[0]} alt="" className="size-16 rounded-lg object-cover"/>}
      <div className="min-w-0 flex-1">
        <p className="wrap-break-word font-bold">{item.brand} {item.model_name}</p>
        <LocalizedFootwear item={item}/>
        <p className="muted text-sm">{dollars(item.price_cents)} · {managed?'Storefront bid':modes[item.listing_type]} · <span className="capitalize">{label}</span></p>
        {hasStock&&<p className="muted text-sm">{item.variant_quantity} available in this size</p>}
        {scheduled&&item.storefront_starts_at&&<p className="text-sm text-sky-300">Publishes <time dateTime={item.storefront_starts_at}>{new Date(item.storefront_starts_at).toLocaleString()}</time></p>}
        {suppressed?<p className="muted text-sm">This drop did not publish during an account restriction. <Link href="/profile?view=notices" className="underline">Account notices</Link>. Relist once your access is restored.</p>
          :closed&&item.high_bid_cents==null&&<p className="muted text-sm">Closed with no bids.</p>}
      </div>
      {managed?<div className="flex flex-wrap gap-2">
        {closed&&item.high_bid_cents==null&&(relisted?<span className="muted text-sm">Relisted</span>:<button type="button" disabled={busy} onClick={()=>void relist()}>Relist now</button>)}
      </div>:<div className="flex flex-wrap gap-2">
        <button disabled={busy} aria-expanded={editing} onClick={()=>{setEditing(!editing);setEditingStock(false);setNote('');}}>{editing?'Cancel':'Edit'}</button>
        {hasStock&&variantsEnabled&&<button disabled={busy} aria-expanded={editingStock} onClick={()=>{setEditingStock(!editingStock);setEditing(false);setNote('');}}>{editingStock?'Cancel stock edit':'Edit stock'}</button>}
        <button disabled={busy} onClick={remove}>Delete</button>
      </div>}
    </div>
    {showBidSettings&&<StorefrontBidSettings listingId={item.id} canEnd={!scheduled} onEnded={ended}
      initialMessagesEnabled={item.storefront_bid_messages_enabled??false}/>}
    {closed&&item.high_bid_cents!=null&&<StorefrontSellerSettlement listingId={item.id} highestBid={item.high_bid_cents} relisted={relisted} relisting={busy} onRelist={()=>void relist()}/>}
    {editingStock&&<form onSubmit={saveStock} className="flex flex-wrap items-end gap-2">
      <label>Available quantity for {listingSize(item)}<input name="quantity" type="number" min={0} max={10000} step={1} defaultValue={item.variant_quantity??0} required disabled={busy}/></label>
      <button className="primary" disabled={busy}>{busy?'Saving…':'Save stock'}</button>
    </form>}
    {editing&&<form onSubmit={save}>
      <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <label>Brand<input name="brand" defaultValue={item.brand} required maxLength={64} readOnly={hasStock}/></label>
        <label>Main Color<select name="main_color" defaultValue={item.main_color??''}>
          <option value="">Not specified</option>{colors.map(color=><option key={color}>{color}</option>)}
        </select></label>
        {item.product_category!=='streetwear'&&(hasStock
          ?<label>Footwear sizing<input name="footwear_sizing" type="hidden" value={item.footwear_sizing??''}/><span className="block">{item.footwear_sizing?footwearSizingLabels[item.footwear_sizing]:'Unspecified'}</span></label>
          :<FootwearSizingField value={item.footwear_sizing} brand={item.brand} required={Boolean(item.footwear_sizing)}/>)}
        {hasStock?<label>Sizing system<input name="size_system" value={item.size_system??'US'} readOnly/></label>
          :<label>Sizing system<select name="size_system" defaultValue={item.size_system??'US'}>
            {sizeSystems.map(system=><option key={system}>{system}</option>)}
          </select></label>}
        <label>Size<input name="size" type="number" min=".5" max="51" step=".1" defaultValue={item.us_size} readOnly={hasStock} required/></label>
        <label>Condition<select name="condition" defaultValue={item.condition}>
          {conditions.map(value=><option key={value} value={value}>{conditionLabels[value]}</option>)}
        </select></label>
        <label>Box status<select name="box_status" defaultValue={item.box_status}>
          {boxes.map(value=><option key={value} value={value}>{boxLabels[value]}</option>)}
        </select></label>
        <label>Price (USD)<input name="price" type="number" min="5" max="10000" step=".01" required defaultValue={(item.price_cents/100).toFixed(2)}/></label>
        <label>Listing mode<select name="listing_type" defaultValue={item.listing_type}>
          {item.listing_type==='timed_auction'&&<option value="timed_auction">Timed auction</option>}
          <option value="buy_now">Fixed price</option>
          {!hasStock&&<option value="live_auction">Queue for live</option>}
        </select></label>
        <label className="sm:col-span-2">Description / Notes (Optional)
          <textarea className="w-full" name="description" rows={3} maxLength={2000} defaultValue={item.description??''}/>
        </label>
        <button className="primary sm:col-span-2">{busy?'Saving…':'Save changes'}</button>
      </fieldset>
    </form>}
    {note&&<p ref={noteRef} tabIndex={-1} role="status">{note}</p>}
  </li>;
}
