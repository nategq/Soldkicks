'use client';

import Image from 'next/image';
import Link from 'next/link';
import {useState} from 'react';
import LocalizedFootwear from '@/components/LocalizedFootwear';
import {dollars} from '@/lib/market';
import {useSavedItems} from './saved-store';

export default function SavedItems({userId}:{userId:string}){
  const {saved,remove}=useSavedItems(userId);
  const [note,setNote]=useState('');
  return <section className="panel space-y-3">
    <h2>Saved Items</h2>
    <p className="muted">Items are saved in this browser, not synced across devices.</p>
    {!saved.length&&<div className="space-y-2">
      <p>No saved items yet. Save a pair from a listing to find it here later.</p>
      <Link href="/marketplace" className="button">Browse sneakers</Link>
    </div>}
    <ul className="divide-y divide-zinc-800">
      {saved.map(item=><li key={item.id} className="flex flex-wrap items-center gap-3 py-4">
        <Link href={item.href} className="flex min-w-0 flex-1 items-center gap-3 hover:underline">
          {item.photoUrl&&<Image unoptimized width={64} height={64} src={item.photoUrl} alt="" className="size-16 rounded-lg object-cover"/>}
          <div><p className="break-words font-semibold">{item.title}</p>
          <p className="muted text-sm">{dollars(item.priceCents)} when saved</p></div>
        </Link>
        {item.sizeSnapshot&&<LocalizedFootwear item={item.sizeSnapshot}/>}
        <button type="button" className="button" aria-label={'Remove '+item.title+' from saved items'} onClick={()=>{
          setNote(remove(item.id)?'Removed from Saved Items.':'Could not update Saved Items in this browser.');
        }}>Remove</button>
      </li>)}
    </ul>
    {note&&<p role="status">{note}</p>}
  </section>;
}
