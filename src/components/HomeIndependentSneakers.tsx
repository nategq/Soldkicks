'use client';

import {useCallback,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {AdminModeratableCard} from './AdminListingModeration';
import HomeSellerExposure from './HomeSellerExposure';
import ProductPreviewCard from './ProductPreviewCard';
import useRealtimeRefresh from './useRealtimeRefresh';
import {cardDetailText} from '@/lib/listing-card-data';
import {dollars,listingSize} from '@/lib/market';
import type {FreshSellerCard} from '@/lib/home-fresh-server';

const showStep=12;

function timeLeft(seconds:number){
  if(seconds>=86400)return Math.floor(seconds/86400)+'d '+Math.floor(seconds%86400/3600)+'h';
  if(seconds>=3600)return Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m';
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}

export default function HomeIndependentSneakers({initial,enabled}:{initial:FreshSellerCard[]|null;enabled:boolean}){
  const [requested,setRequested]=useState(showStep);
  const firstNewCard=useRef<number|null>(null);
  const grid=useRef<HTMLUListElement>(null);
  const [brand,setBrand]=useState('');
  const [now,setNow]=useState<number|null>(null);
  const load=useCallback(async (signal:AbortSignal)=>{
    const response=await fetch('/api/home/fresh',{signal,cache:'no-store'});
    if(!response.ok)throw new Error('Fresh marketplace unavailable');
    const {items}=await response.json() as {items:FreshSellerCard[]};
    if(!Array.isArray(items))throw new Error('Fresh marketplace unavailable');
    return items;
  },[]);
  const {value,failed}=useRealtimeRefresh<FreshSellerCard[]|null>(initial,enabled,load);
  const hasTimedBids=value?.some(item=>item.top_seller_bid);
  useEffect(()=>{
    if(!hasTimedBids)return;
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[hasTimedBids]);
  const seenSellers=new Set<string>();
  const all=(value??[]).filter(item=>{
    if(item.top_seller_bid&&now!==null&&!(item.ends_at&&Date.parse(item.ends_at)>now))return false;
    if(seenSellers.has(item.seller_id))return false;
    seenSellers.add(item.seller_id);
    return true;
  });
  const brands=[...new Set(all.map(item=>item.brand))].sort((a,b)=>a.localeCompare(b));
  const filtered=brand?all.filter(item=>item.brand===brand):all;
  const visible=filtered.slice(0,requested);
  const setFilter=(value:string)=>{setBrand(value);setRequested(showStep);};
  useEffect(()=>{
    if(firstNewCard.current===null)return;
    grid.current?.children[firstNewCard.current]?.querySelector<HTMLElement>('[data-exposure=listing]')?.focus();
    firstNewCard.current=null;
  },[requested]);
  return <section id="sneaker-feed" aria-labelledby="fresh-marketplace-heading" className="min-w-0 scroll-mt-32">
    <details open className="group space-y-3">
      <summary className="min-h-11 cursor-pointer list-none rounded-lg px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F58426] [&::-webkit-details-marker]:hidden">
        <h2 id="fresh-marketplace-heading" className="flex min-h-11 items-center justify-between gap-2">
          Fresh on the Marketplace <span aria-hidden="true" className="shrink-0 text-[#F58426] group-open:rotate-180">▴</span>
        </h2>
      </summary>
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
        <p className="muted text-sm">Discover one featured listing per seller.</p>
        {(brands.length>1||brand)&&<label className="text-sm" htmlFor="fresh-brand-filter">Featured brand
          <select id="fresh-brand-filter" className="min-h-11 max-w-full" value={brand} onChange={event=>setFilter(event.target.value)}>
            <option value="">All brands</option>
            {brand&&!brands.includes(brand)&&<option value={brand}>{brand}</option>}
            {brands.map(name=><option key={name} value={name}>{name}</option>)}
          </select>
        </label>}
      </div>
      {failed&&<p role="status" className="muted text-sm">Featured listings couldn’t refresh. Retrying automatically.</p>}
      {value===null?<p className="panel muted">{failed||!enabled?'Featured listings are temporarily unavailable.':'Loading featured listings…'}</p>:!all.length?<p className="panel muted">{failed?'Featured listings are temporarily unavailable.':'No independent seller listings are eligible to be featured right now.'}</p>:!visible.length?<div className="panel flex flex-wrap items-center gap-3"><p className="muted">No featured listings match this brand.</p><button type="button" className="min-h-11" onClick={()=>setFilter('')}>Clear filter</button></div>:
        <ul ref={grid} id="fresh-marketplace-cards" className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4 xl:grid-cols-5">
          {visible.map(item=>{
            const sellerName=item.seller?.username?'@'+item.seller.username:'Seller storefront';
            const details=[cardDetailText(item),listingSize(item)].filter(Boolean).join(' · ');
            const shop='/sellers/'+encodeURIComponent(item.seller_id);
            const remaining=item.top_seller_bid&&item.ends_at&&now!==null?Math.max(0,Math.ceil((Date.parse(item.ends_at)-now)/1000)):null;
            const status=item.top_seller_bid?(remaining===null?'Timed Auction':'Timed Auction · '+timeLeft(remaining)+' left'):'Fixed price';
            return <li key={item.seller_id} className="min-w-0">
              <HomeSellerExposure token={item.tracking_token}>
                <AdminModeratableCard listingId={item.id} showEnd={Boolean(item.top_seller_bid)}>
                  <div className="grid h-full min-w-0 grid-rows-[1fr_auto]">
                    <ProductPreviewCard href={shop+'?listing='+encodeURIComponent(item.id)} exposure="listing"
                      actionHint={item.fixed_checkout_unavailable&&!item.top_seller_bid?'View listing · Checkout unavailable':'View listing'}
                      title={item.brand+' '+item.model_name} details={details} metadata={details} photo={item.photo_urls[0]}
                      price={dollars(item.high_bid_cents??item.price_cents)} status={status} timed={Boolean(item.top_seller_bid)}/>
                    <Link href={shop} prefetch={false} data-exposure="storefront" title={sellerName} className="flex min-h-11 min-w-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-sky-200 underline underline-offset-2 hover:text-white focus-visible:outline-2 focus-visible:outline-[#F58426]"><span className="truncate">{sellerName}</span><span aria-hidden="true">↗</span></Link>
                  </div>
                </AdminModeratableCard>
              </HomeSellerExposure>
            </li>;
          })}
        </ul>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {visible.length>0&&<span className="sr-only" aria-live="polite">{visible.length} of {filtered.length} featured sellers shown.</span>}
        {visible.length<filtered.length&&<button type="button" aria-controls="fresh-marketplace-cards" className="min-h-11" onClick={()=>{firstNewCard.current=visible.length;setRequested(current=>current+showStep);}}>Show more sellers</button>}
        <Link href="/marketplace" className="inline-flex min-h-11 items-center text-sm font-semibold text-sky-200 underline underline-offset-4 hover:text-white">View Full Marketplace <span className="ml-1" aria-hidden="true">→</span></Link>
      </div>
    </details>
  </section>;
}
