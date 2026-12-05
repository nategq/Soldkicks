'use client';

import LocalizedFootwear from '@/components/LocalizedFootwear';
import ShopCategoryFilters from './ShopCategoryFilters';
import AdminRemoveListing from '@/components/AdminListingModeration';
import {useEffect,useRef,useState} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useClock} from '@/components/ListingCard';
import {conditionLabels,dollars,type Listing} from '@/lib/market';
import {featuredListingId,sellerCatalogHref,sellerCatalogId,sellerCatalogOptions,sellerCategoryMatches,type SellerCategoryFilter} from '@/lib/seller-catalog-navigation';
import FeaturedSneaker from './FeaturedSneaker';
import {RemoveStorefrontListing} from './StorefrontSellerActions';
import {storefrontAuctionSeconds} from './storefront-timers';
import StorefrontSwipe,{StorefrontListingStatus,type SwipeListing} from './StorefrontSwipe';

type CatalogListing=SwipeListing & {managed:boolean};

export type StorefrontFeatured=Listing&{storefront_duration_seconds?:number|null};
const refreshIntervalMs=15_000;

export default function StorefrontCatalog({items,featured,selected,ownsStore,currentHref,userId,renderedAt,previousHref,nextHref,official=false,inventoryFailed=false,filter='all',autoSwipe=false}:{
  items:CatalogListing[];
  official?:boolean;
  inventoryFailed?:boolean;
  filter?:SellerCategoryFilter;
  autoSwipe?:boolean;
  featured?:StorefrontFeatured;
  selected:boolean;
  banner?:string|null;
  ownsStore:boolean;
  currentHref:string;
  userId:string|null;
  renderedAt:number;
  previousHref:string|null;
  nextHref:string|null;
}){
  const [swipeStart,setSwipeStart]=useState<string|null>(autoSwipe?'':null);
  const tick=useClock();
  const now=tick??renderedAt;
  const router=useRouter();
  const refreshed=useRef(new Set<string>());
  const lastRefresh=useRef(renderedAt);
  const expired=(item:Pick<CatalogListing,'listing_type'|'ends_at'>)=>item.listing_type==='timed_auction'&&storefrontAuctionSeconds(item.ends_at,now)===0;
  const visible=items.filter(item=>!expired(item));

  // Only the signed-in winner can use their prior item link to finish paying.
  const won=featured?.listing_type==='timed_auction'&&featured.storefront_duration_seconds==null&&userId!==null&&!ownsStore&&featured.high_bidder_id===userId;
  const highlighted=featured&&(!expired(featured)||won)?featured:undefined;
  // Do not expose an expired winner's payment-only link in the browse gallery.
  const swipeItems=highlighted&&!expired(highlighted)&&sellerCategoryMatches(filter,highlighted.footwear_category)?[highlighted,...visible]:visible;

  useEffect(()=>{
    if(tick===null) return;
    let needsRefresh=false;
    for(const item of featured?[...items,featured]:items){
      if(item.listing_type!=='timed_auction'||!item.ends_at||storefrontAuctionSeconds(item.ends_at,tick)>0) continue;
      const key=item.id+':'+item.ends_at;
      if(refreshed.current.has(key)) continue;
      refreshed.current.add(key);
      needsRefresh=true;
    }
    // The card disappears immediately. Re-read once to fill its spot and
    // update pagination; do not fetch on every tick or spin on stale data.
    if(needsRefresh&&document.visibilityState==='visible'){
      lastRefresh.current=Date.now();
      router.refresh();
    }
  },[items,featured,tick,router]);

  useEffect(()=>{
    const update=()=>{
      if(document.visibilityState!=='visible'||Date.now()-lastRefresh.current<refreshIntervalMs) return;
      lastRefresh.current=Date.now();
      router.refresh();
    };
    const timer=window.setInterval(update,refreshIntervalMs);
    document.addEventListener('visibilitychange',update);
    return ()=>{
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',update);
    };
  },[router]);

  const listingHref=(id:string)=>sellerCatalogOptions(sellerCatalogHref(currentHref,id,1,'featured'),filter);

  return <>
    {highlighted&&<section id={featuredListingId} className="mx-auto max-w-2xl scroll-mt-24 space-y-3" aria-label="Featured listing">
      {(visible.length>0||previousHref||nextHref)&&<div className="flex flex-wrap gap-2">
        <a href={'#'+sellerCatalogId} className="button min-h-11">
          {official?'See more Official Drops':'See more from this seller'} <span aria-hidden="true">↓</span>
        </a>
        {swipeItems.length>0&&<button type="button" className="min-h-11" onClick={()=>setSwipeStart(swipeItems[0].id)}>Swipe through this shop</button>}
      </div>}
      <FeaturedSneaker item={highlighted} userId={userId} now={now}/>
      {ownsStore&&highlighted.storefront_duration_seconds==null&&<RemoveStorefrontListing key={highlighted.id} id={highlighted.id} name={highlighted.brand+' '+highlighted.model_name} returnTo={currentHref}/>}
    </section>}
    {selected&&!highlighted&&<p role="status">This item is no longer available.</p>}
    <section id={sellerCatalogId} tabIndex={-1} aria-labelledby="seller-catalog-title" className="scroll-mt-24 space-y-3 rounded-xl border border-[#006BB6]/40 bg-zinc-900/35 p-3 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="seller-catalog-title">{official?(highlighted?'More SoldKicks Official Drops':'SoldKicks Official Drops'):highlighted?'More From This Seller':'Shop all sneakers'}</h2>
        {visible.length>0&&<button type="button" className="min-h-11" data-swipe-launch onClick={()=>setSwipeStart(visible[0].id)}>Swipe view</button>}
      </div>
      <ShopCategoryFilters baseHref={currentHref} filter={filter} listing={highlighted?.id}/>
      {inventoryFailed&&<p role="status" className="muted">The rest of this shop is temporarily unavailable. Try refreshing.</p>}
      {!inventoryFailed&&visible.length===0&&<p className="muted">{filter==='all'?"No "+(highlighted?'other ':'')+"items for sale right now.":'No listings match this category.'}</p>}
      <ul className="space-y-3">
        {visible.map(item=><li key={item.id} className="min-w-0">
          <Link href={listingHref(item.id)}
            className="grid min-h-24 grid-cols-[minmax(5rem,32%)_minmax(0,1fr)] overflow-hidden rounded-xl border border-[#006BB6]/40 bg-zinc-950/90 transition-colors hover:border-sky-400">
            <div className="relative min-h-24 self-stretch bg-zinc-900">
              {item.photo_urls[0]&&<Image src={item.photo_urls[0]} alt={item.brand+' '+item.model_name} fill unoptimized
                sizes="(max-width: 767px) 30vw, 220px" className="object-contain"/>}
            </div>
            <div className="min-w-0 space-y-1 self-center p-2.5 sm:p-3">
              {item.style_code_sku&&<p className="text-xs font-semibold tracking-wide text-sky-200">{item.style_code_sku}</p>}
              <p className="font-semibold wrap-break-word">{item.brand} {item.model_name}</p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-zinc-300">
                {item.listing_group_id&&<span>Select size</span>}
                <LocalizedFootwear item={item} interactive={false} showSize={!item.listing_group_id}/>
                {item.condition&&<span>{conditionLabels[item.condition]}</span>}
              </div>
              <p className="font-bold text-[#F58426]">{item.listing_group_id?'From ':''}{dollars(item.high_bid_cents??item.price_cents)}</p>
              <StorefrontListingStatus item={item} now={now}/>
            </div>
          </Link>
          <AdminRemoveListing listingId={item.id} compact showEnd={item.listing_type==='timed_auction'}/>
          {ownsStore&&!item.managed&&<RemoveStorefrontListing id={item.id} name={item.brand+' '+item.model_name}/>}
        </li>)}
      </ul>
      {(previousHref||nextHref)&&<nav aria-label="Storefront pages" className="flex flex-wrap gap-3">
        {previousHref&&<Link className="button" href={previousHref}>Previous page</Link>}
        {nextHref&&<Link className="button" href={nextHref}>Next page</Link>}
      </nav>}
    </section>
    {swipeStart!==null&&<StorefrontSwipe initialId={swipeStart||swipeItems[0]?.id||null} items={swipeItems} baseHref={currentHref} filter={filter} listing={highlighted?.id} now={now}
      onClose={()=>setSwipeStart(null)} previousHref={previousHref} nextHref={nextHref}/>}
  </>;
}
