'use client';

import {useCallback,useState} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {homeIndependentLimit,homePageSize,homeSneakers,type HomeSneaker} from '@/lib/inventory-feed';
import {dollars,listingSize} from '@/lib/market';
import useRealtimeRefresh from './useRealtimeRefresh';

export default function HomeSneakers({initial,official=false,enabled}:{initial:HomeSneaker[];official?:boolean;enabled:boolean}){
  const [count,setCount]=useState(homePageSize);
  const visibleCount=official?count:Math.min(count,homeIndependentLimit);
  const load=useCallback((signal:AbortSignal)=>homeSneakers(browserDb(),official,visibleCount,signal),[official,visibleCount]);
  const {value:items,failed}=useRealtimeRefresh(initial,enabled,load);
  if(official && !items.length) return null;
  const canLoadMore=items.length>visibleCount&&(official||visibleCount<homeIndependentLimit);
  return <section id={official?'official-drops':'sneaker-feed'} className="space-y-4">
    <h2>{official?'SoldKicks Official Drops':'Fresh on the Marketplace'}</h2>
    {failed&&<p role="status">Inventory could not refresh. Retrying automatically.</p>}
    {!items.length?<p className="panel muted">No sneakers match this view.</p>:<div className="grid grid-cols-3 gap-2 sm:gap-4">
      {items.slice(0,visibleCount).map(item=><Link
        key={item.id}
        href={official?'/marketplace?listing='+item.id:'/sellers/'+item.seller_id+'?listing='+item.id}
        className="min-w-0 space-y-1">
        {item.photo_urls[0]?<Image unoptimized width={320} height={320} src={item.photo_urls[0]} alt={item.model_name} className="aspect-square w-full rounded-xl object-cover" loading="lazy"/>:<div className="aspect-square rounded-xl bg-zinc-800"/>}
        {!official&&<p className="font-semibold truncate">@{item.seller?.username??'Seller'}</p>}
        <p className="text-xs wrap-break-word">{item.brand} {item.model_name}</p>
        <p className="muted text-xs">{listingSize(item)}</p>
        <p className="font-black tabular-nums">{dollars(item.price_cents)}</p>
      </Link>)}
    </div>}
    {(canLoadMore||!official)&&<div className="flex flex-wrap items-center gap-4">
      {canLoadMore&&<button
        onClick={()=>setCount(current=>official?current+homePageSize:Math.min(current+homePageSize,homeIndependentLimit))}
      >{official?'Load More Drops':'Load More Sneakers'}</button>}
      {!official&&<Link href="/marketplace" className="text-emerald-400 text-sm">View Full Marketplace →</Link>}
    </div>}
  </section>;
}
