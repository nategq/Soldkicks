'use client';

import Image from 'next/image';
import Link from 'next/link';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {dollars,formattedFootwearSize,send} from '@/lib/market';
import {stripeHostedTestCheckoutUrl} from '@/lib/storefront-preview-policy';

type Card={id:string;brand:string;model:string;size:number;sizeSystem:string|null;sizing:'mens'|'womens'|null;
  condition:string;priceCents:number;retailCents:number|null;photo:string|null};
type Merch={queue:Card[];buyNow:Card|null;queueOptions:Card[]|null;buyNowOptions:Card[]|null;checkoutEnabled:boolean};
const title=(card:Card)=>[card.brand,card.model].filter(Boolean).join(' ');
const shoeSize=(card:Card)=>formattedFootwearSize(card.size,card.sizeSystem,card.sizing);
function photoUrl(value:string|null){
  try{const u=new URL(value??'');return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}
}

function Item({card,showPrice=false}:{card:Card;showPrice?:boolean}){
  const photo=photoUrl(card.photo);
  return <div className="flex min-w-0 items-center gap-3">
    {photo&&<Image unoptimized width={56} height={56} className="size-14 rounded-lg object-cover" loading="lazy" src={photo} alt=""/>}
    <div className="min-w-0">
      <p className="font-semibold wrap-break-word">{title(card)}</p>
      <p className="text-sm text-zinc-300">{shoeSize(card)} · {card.condition}</p>
      {showPrice&&<p className="font-bold text-orange-300">{dollars(card.priceCents)}</p>}
      {card.retailCents!=null&&card.retailCents>0&&<p className="text-xs text-zinc-400">Retail {dollars(card.retailCents)}</p>}
    </div>
  </div>;
}

function useMerch(roomId:string,host:boolean){
  const [data,setData]=useState<Merch|null>(null);
  const [failed,setFailed]=useState(false);
  const requestState=useRef({alive:false,revision:0});
  const refresh=useCallback(async()=>{
    const state=requestState.current;
    const attempt=++state.revision;
    try{
      if(document.visibilityState==='hidden')return;
      const res=await fetch('/api/rooms/merch?'+new URLSearchParams({roomId,...(host?{view:'host'}:{})}),{cache:'no-store'});
      if(!res.ok)throw Error('Unavailable');
      const value=await res.json() as Merch;
      if(state.alive&&state.revision===attempt){setFailed(false);setData(value);}
    }catch{if(state.alive&&state.revision===attempt){setFailed(true);setData(null);}}
  },[host,roomId]);
  useEffect(()=>{
    const state=requestState.current;
    state.alive=true;
    const initial=window.setTimeout(refresh,0);
    const timer=window.setInterval(refresh,host?10000:6000);
    document.addEventListener('visibilitychange',refresh);
    return()=>{state.alive=false;++state.revision;clearTimeout(initial);clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
  },[host,refresh]);
  return {data,failed,refresh};
}

export function LiveRoomMerchViewer({roomId,userId,ownsRoom}:{roomId:string;userId:string|null;ownsRoom:boolean}){
  const {data,refresh}=useMerch(roomId,false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const featured=data?.buyNow;
  async function purchase(){
    if(busy||ownsRoom||!featured||!data?.checkoutEnabled)return;
    setBusy(true);setNotice('');
    try{
      const answer=await send('checkout',{listingId:featured.id});
      const url=stripeHostedTestCheckoutUrl(answer.url);
      if(!url)throw Error('Checkout is unavailable.');
      window.location.assign(url);
    }catch(error){setNotice(error instanceof Error?error.message:'Could not open checkout.');await refresh();}
    finally{setBusy(false);}
  }
  if(!data||(!data.queue.length&&!featured))return null;
  return <section aria-label="Sneakers in this live show" className="panel space-y-3">
    {featured&&<section className="space-y-2" aria-label="Pinned Buy Now sneaker">
      <h2 className="text-base font-bold text-orange-300">Pinned Buy Now</h2>
      <Item card={featured} showPrice/>
      {!data.checkoutEnabled?<p className="text-sm text-zinc-300">Checkout is not available for this item yet.</p>:
        !ownsRoom&&(userId?<button type="button" className="primary min-h-11" onClick={()=>void purchase()} disabled={busy}>
          {busy?'Opening checkout…':'Buy Now'}</button>:<Link className="button min-h-11" href="/login">Sign in to buy</Link>)}
      {notice&&<p role="status" className="text-sm">{notice}</p>}
    </section>}
    {data.queue.length>0&&<details open className="space-y-2">
      <summary className="cursor-pointer font-bold text-sky-300">Up Next · {data.queue.length}</summary>
      <ol className="grid gap-2 sm:grid-cols-2">{data.queue.map(card=><li key={card.id} className="rounded-lg border border-zinc-800 p-2"><Item card={card}/></li>)}</ol>
    </details>}
  </section>;
}

export function LiveRoomMerchHost({roomId}:{roomId:string}){
  const {data,failed,refresh}=useMerch(roomId,true);
  const [queueChoice,setQueueChoice]=useState('');
  const [buyChoice,setBuyChoice]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const queue=data?.queue??[];
  async function save(action:'queue'|'buy_now',ids:string[],success:string){
    if(busy)return;
    setBusy(true);setMessage('');
    try{await send('rooms/merch',{roomId,action,ids});setMessage(success);await refresh();}
    catch(error){setMessage(error instanceof Error?error.message:'Could not save live room items.');await refresh();}
    finally{setBusy(false);}
  }
  async function add(e:FormEvent){e.preventDefault();if(!queueChoice||queue.length>=12)return;
    await save('queue',[...queue.map(x=>x.id),queueChoice],'Up Next updated.');setQueueChoice('');}
  if(!data?.queueOptions||!data.buyNowOptions)return failed?<p role="status" className="muted">Live room items are temporarily unavailable.</p>:null;
  const queuedIds=queue.map(x=>x.id);
  const options=data.queueOptions.filter(x=>!queuedIds.includes(x.id));
  const pin=data.buyNow;
  return <details className="panel space-y-4">
    <summary className="cursor-pointer font-bold text-sky-300">Up Next &amp; Buy Now</summary>
    <p className="text-sm text-zinc-300">Choose which sneakers viewers see. The queue does not open bidding or change your live auction pin.</p>
    <form className="space-y-2" onSubmit={add}>
      <label>Up Next sneaker<select value={options.some(x=>x.id===queueChoice)?queueChoice:''} onChange={e=>setQueueChoice(e.target.value)}>
        <option value="">Choose from Live Queue</option>{options.map(x=><option key={x.id} value={x.id}>{title(x)} · {shoeSize(x)}</option>)}
      </select></label>
      <button className="button" disabled={busy||!queueChoice||queue.length>=12}>Add to Up Next</button>
    </form>
    <ol aria-label="Public Up Next order" className="space-y-2">{queue.map((card,i)=><li key={card.id} className="flex flex-wrap items-center justify-between gap-2">
      <Item card={card}/>
      <div className="flex flex-wrap gap-1">
        <button type="button" className="button" aria-label={'Move '+title(card)+' earlier'} disabled={busy||i===0} onClick={()=>{
          const order=[...queuedIds];[order[i-1],order[i]]=[order[i],order[i-1]];void save('queue',order,'Up Next reordered.');
        }}>↑</button>
        <button type="button" className="button" aria-label={'Remove '+title(card)+' from Up Next'} disabled={busy}
          onClick={()=>void save('queue',queuedIds.filter(id=>id!==card.id),'Removed from Up Next.')}>Remove</button>
      </div>
    </li>)}</ol>
    <form className="space-y-2" onSubmit={e=>{e.preventDefault();if(buyChoice)void save('buy_now',[buyChoice],'Buy Now item pinned.');}}>
      <label>Fixed-price sneaker<select value={data.buyNowOptions.some(x=>x.id===buyChoice)?buyChoice:''} onChange={e=>setBuyChoice(e.target.value)}>
        <option value="">Choose an active fixed-price listing</option>{data.buyNowOptions.map(x=><option key={x.id} value={x.id}>{title(x)} · {shoeSize(x)} · {dollars(x.priceCents)}</option>)}
      </select></label>
      <button className="button" disabled={busy||!buyChoice}>Pin Buy Now</button>
    </form>
    {pin&&<div className="space-y-2"><Item card={pin} showPrice/>
      <button type="button" className="button" disabled={busy} onClick={()=>void save('buy_now',[],'Buy Now item unpinned.')}>Unpin Buy Now</button>
    </div>}
    {!data.checkoutEnabled&&<p className="text-sm text-zinc-300">Pinned items can be shown now. Independent fixed-price checkout is not available here yet.</p>}
    <p role="status" className="text-sm">{message}</p>
  </details>;
}
