'use client';

import {useCallback,useEffect,useState} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {homeIndependentLimit,homePageSize,homeSneakers,type HomeSneaker} from '@/lib/inventory-feed';
import {dollars} from '@/lib/market';
import type {FeedPreference} from '@/lib/buyer-feed';
import LocalizedFootwear from './LocalizedFootwear';
import useRealtimeRefresh from './useRealtimeRefresh';
import {AdminModeratableCard} from './AdminListingModeration';

function timeLeft(seconds:number){
  if(seconds>=86400)return Math.floor(seconds/86400)+'d '+Math.floor(seconds%86400/3600)+'h';
  if(seconds>=3600)return Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m';
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}

export default function HomeSneakers({initial,official=false,enabled,preference}:{initial:HomeSneaker[];official?:boolean;enabled:boolean;preference?:FeedPreference}){
  const [count,setCount]=useState(homePageSize);
  const visibleCount=official?count:Math.min(count,homeIndependentLimit);
  const load=useCallback((signal:AbortSignal)=>homeSneakers(browserDb(),official,visibleCount,signal,preference),[official,visibleCount,preference]);
  const {value:items,failed}=useRealtimeRefresh(initial,enabled,load);
  const [now,setNow]=useState<number|null>(null);
  const hasTimedBids=!official&&items.some(item=>item.top_seller_bid);
  useEffect(()=>{
    if(!hasTimedBids)return;
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[hasTimedBids]);
  const available=items.filter(item=>!item.top_seller_bid||now===null||Boolean(item.ends_at&&Date.parse(item.ends_at)>now));
  if(official && !available.length) return null;
  const canLoadMore=available.length>visibleCount&&(official||visibleCount<homeIndependentLimit);
  return <section id={official?'official-drops':'sneaker-feed'} className="space-y-4">
    <h2>{official?'SoldKicks Official Drops':'Fresh on the Marketplace'}</h2>
    {preference?.category&&<Link href="/profile?view=settings" className="text-xs underline">Personalized feed · Edit preferences</Link>}
    {failed&&<p role="status">Inventory could not refresh. Retrying automatically.</p>}
    {!available.length?<p className="panel muted">No sneakers match this view.</p>:<div className="grid grid-cols-3 gap-2 sm:gap-4">
      {available.slice(0,visibleCount).map(item=>{
        const remaining=item.top_seller_bid&&item.ends_at&&now!==null?Math.max(0,Math.ceil((Date.parse(item.ends_at)-now)/1000)):null;
        return <AdminModeratableCard key={item.id} listingId={item.id} showEnd={Boolean(item.top_seller_bid)}><Link
        href={official?'/marketplace?listing='+item.id:'/sellers/'+item.seller_id+'?listing='+item.id}
        className="min-w-0 space-y-1">
        {item.photo_urls[0]?<Image unoptimized width={320} height={320} src={item.photo_urls[0]} alt={item.model_name} className="aspect-square w-full rounded-xl object-cover" loading="lazy"/>:<div className="aspect-square rounded-xl bg-zinc-800"/>}
        {!official&&<p className="font-semibold truncate">@{item.seller?.username??'Seller'}</p>}
        {item.top_seller_bid&&<p className="text-xs font-semibold text-orange-300">Top Seller Timed Bid</p>}
        <p className="text-xs wrap-break-word">{item.brand} {item.model_name}</p>
        {item.listing_group_id&&<p className="muted text-xs">Select size</p>}
        <LocalizedFootwear item={item} showSize={!item.listing_group_id} interactive={false}/>
        <p className="font-black tabular-nums">{item.listing_group_id?'From ':''}{dollars(item.high_bid_cents??item.price_cents)}</p>
        {item.top_seller_bid&&<p className="muted text-xs tabular-nums">{remaining===null?'Bidding open':'Ends in '+timeLeft(remaining)}</p>}
      </Link></AdminModeratableCard>;})}
    </div>}
    {(canLoadMore||!official)&&<div className="flex flex-wrap items-center gap-4">
      {canLoadMore&&<button
        onClick={()=>setCount(current=>official?current+homePageSize:Math.min(current+homePageSize,homeIndependentLimit))}
      >{official?'Load More Drops':'Load More Sneakers'}</button>}
      {!official&&<Link href="/marketplace" className="text-emerald-400 text-sm">View Full Marketplace →</Link>}
    </div>}
  </section>;
}
