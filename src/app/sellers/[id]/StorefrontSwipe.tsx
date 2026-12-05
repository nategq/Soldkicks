'use client';

import {useEffect,useRef,useState} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import LocalizedFootwear from '@/components/LocalizedFootwear';
import ShopCategoryFilters from './ShopCategoryFilters';
import {conditionLabels,dollars,type Listing} from '@/lib/market';
import {sellerCatalogHref,sellerCatalogId,sellerCatalogOptions,type SellerCategoryFilter} from '@/lib/seller-catalog-navigation';
import {formatStorefrontCountdown,storefrontAuctionSeconds} from './storefront-timers';
import {nearestSwipeItem,resolveSwipeItem} from './swipe-navigation';

export type SwipeListing=Pick<Listing,'id'|'brand'|'model_name'|'photo_urls'|'listing_type'|'ends_at'|
  'listing_group_id'|'us_size'|'size_system'|'product_category'|'apparel_size'|'footwear_sizing'|'footwear_category'|'price_cents'|'high_bid_cents'> & Partial<Pick<Listing,'condition'|'style_code_sku'>>;

export function StorefrontListingStatus({item,now}:{item:SwipeListing;now:number}){
  const timed=item.listing_type==='timed_auction';
  return <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    {timed?<><span className="rounded-full border border-[#F58426]/60 px-2 py-0.5 font-semibold text-[#F7A25F]">Open for Bids</span>
      <span role="timer" aria-live="off" className="px-1 py-0.5 tabular-nums">{formatStorefrontCountdown(storefrontAuctionSeconds(item.ends_at,now))} left</span></>
      :<span className="rounded-full border border-[#006BB6] px-2 py-0.5 font-semibold text-sky-300">Buy Now</span>}
  </div>;
}

export default function StorefrontSwipe({items,baseHref,now,initialId,onClose,previousHref,nextHref,filter,listing}:{items:SwipeListing[];baseHref:string;now:number;initialId:string|null;onClose:()=>void;previousHref:string|null;nextHref:string|null;filter:SellerCategoryFilter;listing?:string|null}){
  const modal=useRef<HTMLDialogElement>(null);
  const track=useRef<HTMLDivElement>(null);
  const slides=useRef(new Map<string,HTMLElement>());
  const [active,setActive]=useState(()=>resolveSwipeItem(items,initialId,0));
  const currentId=resolveSwipeItem(items,active?.id??initialId,active?.index??0)?.id??null;
  const currentIndex=items.findIndex(item=>item.id===currentId);

  function align(id:string|null,animated:boolean){
    const scroller=track.current;
    const item=id&&slides.current.get(id);
    if(!scroller||!item)return;
    const motion=animated&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({top:item.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop,behavior:motion?'smooth':'instant'});
  }

  // A new component mounts for each launch, returning focus to the opening button
  // when the native dialog closes. No payment controls are mounted in the gallery.
  useEffect(()=>{
    const dialog=modal.current;
    if(!dialog)return;
    const openedFrom=document.activeElement;
    const overflow=document.body.style.overflow;
    document.body.style.overflow='hidden';
    if(!dialog.open)dialog.showModal();
    const frame=window.requestAnimationFrame(()=>{
      align(initialId,false);
      track.current?.focus({preventScroll:true});
    });
    return ()=>{
      window.cancelAnimationFrame(frame);
      document.body.style.overflow=overflow;
      if(openedFrom instanceof HTMLElement&&openedFrom.isConnected&&openedFrom!==document.body)openedFrom.focus({preventScroll:true});
      else (document.querySelector<HTMLElement>('[data-swipe-launch]')??document.getElementById(sellerCatalogId))?.focus({preventScroll:true});
    };
  },[initialId]);

  const move=(delta:number)=>{
    const index=currentIndex+delta;
    const item=items[index];
    if(!item)return;
    setActive({id:item.id,index});
    align(item.id,true);
  };
  const updatePosition=()=>{
    const view=track.current;
    if(!view)return;
    const top=view.getBoundingClientRect().top;
    const id=nearestSwipeItem(items.map(item=>({id:item.id,distance:Math.abs((slides.current.get(item.id)?.getBoundingClientRect().top??Infinity)-top)})));
    if(!id)return;
    const index=items.findIndex(item=>item.id===id);
    setActive(value=>value?.id===id?value:{id,index});
  };
  const dismiss=()=>modal.current?.close();

  return <dialog ref={modal} onClose={onClose} aria-labelledby="swipe-heading"
    className="m-auto max-h-[calc(100dvh_-_1rem)] w-[calc(100%_-_1rem)] max-w-xl flex-col overflow-hidden rounded-2xl border border-[#006BB6]/70 bg-zinc-950 p-0 text-zinc-100 shadow-2xl backdrop:bg-black/80 sm:w-[calc(100%_-_2rem)] [&[open]]:flex">
    <div className="flex items-center justify-between gap-3 shrink-0 border-b border-zinc-800 px-3 py-2">
      <div><h2 id="swipe-heading" className="text-base">Sneaker details</h2><p className="text-sm text-zinc-300">Swipe up or down to browse</p></div>
      <button type="button" onClick={dismiss} className="min-h-11">Close</button>
    </div>
    <div className="shrink-0 border-b border-zinc-800 px-3 py-1.5">
      <ShopCategoryFilters baseHref={baseHref} filter={filter} listing={listing} swipe onNavigate={dismiss}/>
    </div>
    <div ref={track} tabIndex={0} aria-label="Swipe through shop listings"
      onScroll={updatePosition}
      onKeyDown={event=>{
        if(event.target!==event.currentTarget)return;
        if(event.key==='ArrowDown'||event.key==='PageDown'){event.preventDefault();move(1);}
        if(event.key==='ArrowUp'||event.key==='PageUp'){event.preventDefault();move(-1);}
      }}
      className="h-[min(68dvh,40rem)] min-h-0 snap-y snap-proximity overflow-y-auto overscroll-y-contain focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-sky-300">
      {items.length===0&&<p className="p-4" role="status">No listings match this category.</p>}
      {items.map(item=><article key={item.id} ref={node=>{if(node)slides.current.set(item.id,node);else slides.current.delete(item.id);}}
        aria-label={item.brand+' '+item.model_name} className="flex min-h-full snap-start snap-always flex-col gap-2 bg-zinc-900 p-3">
        {item.photo_urls[0]&&<Image src={item.photo_urls[0]} alt={item.brand+' '+item.model_name} unoptimized width={680} height={450}
          className="h-[clamp(8rem,34dvh,21rem)] w-full rounded-xl bg-zinc-950 object-contain"/>}
        {item.style_code_sku&&<p className="text-xs font-semibold tracking-wide text-sky-200">{item.style_code_sku}</p>}
        <h3 className="wrap-break-word text-lg font-bold">{item.brand} {item.model_name}</h3>
        <div className="flex flex-wrap items-center gap-2 text-sm text-zinc-300">
          {item.listing_group_id&&<span>Select size</span>}
          <LocalizedFootwear item={item} showSize={!item.listing_group_id}/>
          {item.condition&&<span>{conditionLabels[item.condition]}</span>}
        </div>
        <p className="text-xl font-bold text-[#F58426]">{item.listing_group_id?'From ':''}{dollars(item.high_bid_cents??item.price_cents)}</p>
        <StorefrontListingStatus item={item} now={now}/>
        <Link className="button mt-1 min-h-11 self-start" href={sellerCatalogOptions(sellerCatalogHref(baseHref,item.id,1,'featured'),filter)} onClick={dismiss}>Open listing</Link>
      </article>)}
    </div>
    <div className="flex items-center justify-between gap-2 shrink-0 border-t border-zinc-800 px-3 py-2">
      <button type="button" className="min-h-11" onClick={()=>move(-1)} disabled={currentIndex<=0}>Previous</button>
      <p className="text-sm tabular-nums text-zinc-300" aria-live="polite">{currentIndex<0?'0 listings':(currentIndex+1)+' of '+items.length}</p>
      <button type="button" className="min-h-11" onClick={()=>move(1)} disabled={currentIndex<0||currentIndex>=items.length-1}>Next</button>
    </div>
    {(previousHref||nextHref)&&<nav aria-label="More shop listings" className="flex flex-wrap justify-between gap-2 shrink-0 border-t border-zinc-800 px-3 py-2">
      {previousHref&&<Link className="min-h-11 content-center underline" href={sellerCatalogOptions(previousHref,filter,true)} onClick={dismiss}>Previous shop page</Link>}
      {nextHref&&<Link className="ml-auto min-h-11 content-center underline" href={sellerCatalogOptions(nextHref,filter,true)} onClick={dismiss}>Next shop page</Link>}
    </nav>}
  </dialog>;
}
