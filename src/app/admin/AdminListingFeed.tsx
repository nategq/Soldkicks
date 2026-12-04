'use client';

import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {send} from '@/lib/market';
import AdminRemoveListing from '@/components/AdminListingModeration';

type Item={id:string;title:string;sellerHandle:string|null;href:string;photo:string|null;status:string;listingType:string};
type Page={items:Item[];next:string|null};

export default function AdminListingFeed(){
  const [input,setInput]=useState('');
  const [query,setQuery]=useState('');
  const [page,setPage]=useState<Page|null>(null);
  const [offset,setOffset]=useState(0);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const version=useRef(0);
  const load=useCallback(async (q:string,cursor=0)=>{
    const token=++version.current;
    setBusy(true);setNote('');
    try{
      const data=await send('admin/moderation',{action:'listings',query:q,cursor:String(cursor)}) as Page;
      if(token!==version.current)return;
      if(!Array.isArray(data.items))throw new Error('Listing feed is unavailable.');
      setPage(data);setOffset(cursor);
    }catch(error){
      if(token===version.current)setNote(error instanceof Error?error.message:'Could not load listings.');
    }finally{if(token===version.current)setBusy(false);}
  },[]);
  const invalidate=useCallback(()=>{version.current++;},[]);
  useEffect(()=>{
    const timer=window.setTimeout(()=>void load('',0),0);
    return ()=>{window.clearTimeout(timer);invalidate();};
  },[load,invalidate]);
  function search(event:FormEvent){
    event.preventDefault();const q=input.trim();setQuery(q);void load(q,0);
  }
  return <section className="panel min-w-0 space-y-3" id="listing-moderation" aria-label="Listing moderation">
    <div><h2>Listing moderation</h2>
      <p className="muted text-sm">Review listings and hide rule violations. Removal keeps orders and bids on record.</p></div>
    <form onSubmit={search} className="flex min-w-0 flex-wrap gap-2">
      <label className="min-w-0 flex-1 text-sm">Find a sneaker
        <input type="search" value={input} maxLength={80} onChange={e=>setInput(e.target.value)} placeholder="Brand or model"/>
      </label>
      <button type="submit" disabled={busy} className="self-end">Search</button>
    </form>
    {busy&&<p role="status" className="muted text-sm">Loading listings…</p>}
    {note&&<p role="alert" className="text-sm">{note} <button type="button" onClick={()=>void load(query,offset)}>Retry</button></p>}
    {page&&<>{page.items.length===0?<p className="muted text-sm">No matching listings.</p>:<ul className="divide-y divide-zinc-800">
      {page.items.map(item=><li key={item.id} className="flex min-w-0 flex-wrap items-center gap-2 py-3 sm:gap-4">
        {item.photo&&<Image alt="" src={item.photo} width={56} height={56} unoptimized className="h-14 w-14 shrink-0 rounded-lg object-cover"/>}
        <div className="min-w-0 flex-1">
          <Link href={item.href} prefetch={false} className="wrap-break-word font-semibold underline">{item.title}</Link>
          <p className="muted wrap-break-word text-xs">{item.sellerHandle?'@'+item.sellerHandle:'Seller'} · {item.status} · {item.listingType.replaceAll('_',' ')}</p>
        </div>
        <div className="w-full sm:w-44"><AdminRemoveListing listingId={item.id} compact showEnd={item.status==='active'&&item.listingType!=='buy_now'}
          onRemoved={()=>setPage(current=>current&&({...current,items:current.items.filter(row=>row.id!==item.id)}))}/></div>
      </li>)}
    </ul>}
    {(offset>0||page.next)&&<nav aria-label="Moderation listing pages" className="flex gap-2">
      {offset>0&&<button type="button" disabled={busy} onClick={()=>void load(query,Math.max(0,offset-20))}>Previous</button>}
      {page.next&&<button type="button" disabled={busy} onClick={()=>void load(query,Number(page.next))}>See more listings</button>}
    </nav>}</>}
  </section>;
}
