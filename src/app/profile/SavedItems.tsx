'use client';

import Image from 'next/image';
import Link from 'next/link';
import {useState} from 'react';
import {dollars} from '@/lib/market';
import {useSavedItems,type SavedListing} from './saved-store';
import {savedListingView,type SavedOrder} from './saved-view';

export default function SavedItems({userId}:{userId:string}){
  const {saved,remove,restore}=useSavedItems(userId);
  const [query,setQuery]=useState('');
  const [order,setOrder]=useState<SavedOrder>('recent');
  const [note,setNote]=useState('');
  const [undo,setUndo]=useState<{userId:string;item:SavedListing;index:number}|null>(null);
  const matches=savedListingView(saved,query,order);
  return <section className="panel space-y-3" aria-labelledby="saved-items-title">
    <h2 id="saved-items-title">Saved Items</h2>
    <p className="muted">Saved listings are stored for this account in this browser and do not sync across devices. Saved prices can change.</p>
    {saved.length>0?<div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">Search saved listings
        <input className="min-h-11 min-w-0" type="search" value={query} maxLength={100} onChange={event=>setQuery(event.target.value)} placeholder="Sneaker name"/>
      </label>
      <label className="grid gap-1 text-sm">Sort saved listings
        <select className="min-h-11 min-w-0" value={order} onChange={event=>{
          const next=event.target.value;
          setOrder(next==='price-low'||next==='price-high'?next:'recent');
        }}>
          <option value="recent">Recently saved</option>
          <option value="price-low">Saved price: low to high</option>
          <option value="price-high">Saved price: high to low</option>
        </select>
      </label>
    </div>:<div className="space-y-2">
      <p>No saved items yet. Save a pair from a listing to find it here later.</p>
      <Link href="/marketplace" className="button min-h-11">Browse sneakers</Link>
    </div>}
    {saved.length>0&&<p className="muted text-sm" role="status">{matches.length} of {saved.length} saved listings</p>}
    {saved.length>0&&matches.length===0&&<div className="space-y-2">
      <p>No saved listings match your search.</p>
      <button type="button" className="button min-h-11" onClick={()=>setQuery('')}>Clear search</button>
    </div>}
    {matches.length>0&&<ul className="divide-y divide-zinc-800">
      {matches.map(item=><li key={item.id} className="flex flex-wrap items-center gap-3 py-4">
        <Link href={item.href} className="flex min-w-0 flex-1 items-center gap-3 hover:underline">
          {item.photoUrl&&<Image unoptimized width={64} height={64} src={item.photoUrl} alt="" className="size-16 rounded-lg object-cover"/>}
          <div><p className="break-words font-semibold">{item.title}</p>
          <p className="muted text-sm">{dollars(item.priceCents)} when saved</p></div>
        </Link>
        <button type="button" className="button min-h-11" aria-label={'Remove '+item.title+' from saved items'} onClick={()=>{
          const index=saved.findIndex(entry=>entry.id===item.id);
          if(remove(item.id)){
            setUndo({userId,item,index});
            setNote('Removed from Saved Items.');
          }else setNote('Could not update Saved Items in this browser.');
        }}>Remove</button>
      </li>)}
    </ul>}
    {note&&<p role="status">{note}</p>}
    {undo?.userId===userId&&<button type="button" className="button min-h-11" onClick={()=>{
      if(restore(undo.item,undo.index)){
        setUndo(null);
        setNote('Restored to Saved Items.');
      }else setNote('Could not restore this saved listing. You can try again.');
    }}>Undo last removal</button>}
  </section>;
}
