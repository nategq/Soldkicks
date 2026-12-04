'use client';

import AdminRemoveListing from '@/components/AdminListingModeration';
import {useEffect,useRef} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useClock} from '@/components/ListingCard';
import {dollars,listingSize,type Listing} from '@/lib/market';
import {storefrontLogo} from '@/lib/storefront';
import {featuredListingId,sellerCatalogHref,sellerCatalogId} from '@/lib/seller-catalog-navigation';
import FeaturedSneaker from './FeaturedSneaker';
import {RemoveStorefrontListing} from './StorefrontSellerActions';
import {formatStorefrontCountdown,storefrontAuctionSeconds} from './storefront-timers';

type CatalogListing=Pick<Listing,'id'|'brand'|'model_name'|'photo_urls'|'listing_type'|'ends_at'|
  'us_size'|'size_system'|'product_category'|'apparel_size'|'footwear_sizing'|'price_cents'|'high_bid_cents'> & {managed:boolean};

export type StorefrontFeatured=Listing&{storefront_duration_seconds?:number|null};
const refreshIntervalMs=15_000;

export default function StorefrontCatalog({items,featured,selected,banner,ownsStore,currentHref,userId,renderedAt,previousHref,nextHref,official=false,inventoryFailed=false}:{
  items:CatalogListing[];
  official?:boolean;
  inventoryFailed?:boolean;
  featured?:StorefrontFeatured;
  selected:boolean;
  banner:string|null;
  ownsStore:boolean;
  currentHref:string;
  userId:string|null;
  renderedAt:number;
  previousHref:string|null;
  nextHref:string|null;
}){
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

  return <>
    {highlighted&&<section id={featuredListingId} className="mx-auto max-w-2xl scroll-mt-24 space-y-3" aria-label="Featured listing">
      {(visible.length>0||previousHref||nextHref)&&<a href={'#'+sellerCatalogId} className="button min-h-11">
        {official?'See more Official Drops':'See more from this seller'} <span aria-hidden="true">↓</span>
      </a>}
      <FeaturedSneaker item={highlighted} userId={userId} now={now}/>
      {ownsStore&&highlighted.storefront_duration_seconds==null&&<RemoveStorefrontListing key={highlighted.id} id={highlighted.id} name={highlighted.brand+' '+highlighted.model_name} returnTo={currentHref}/>}
    </section>}
    {selected&&!highlighted&&<p role="status">This item is no longer available.</p>}
    <section id={sellerCatalogId} aria-labelledby="seller-catalog-title" className="relative isolate scroll-mt-24 overflow-hidden rounded-xl border border-[#006BB6]/40 p-3 space-y-3 sm:p-5">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 flex items-center justify-center opacity-10"><Image src={banner??storefrontLogo} alt="" width={640} height={320} unoptimized className={banner?'size-full object-cover':'h-auto w-full max-w-xl object-contain'}/></div>
      <h2 id="seller-catalog-title">{official?(highlighted?'More SoldKicks Official Drops':'SoldKicks Official Drops'):highlighted?'More From This Seller':'Items for Sale'}</h2>
      {inventoryFailed&&<p role="status" className="muted">The rest of this shop is temporarily unavailable. Try refreshing.</p>}
      {!inventoryFailed&&visible.length===0&&<p className="muted">No {highlighted?'other ':''}items for sale right now.</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {visible.map(item=><li key={item.id} className="min-w-0">
          <Link href={sellerCatalogHref(currentHref,item.id,1,'featured')} className="block space-y-1 rounded-xl bg-zinc-950/90 p-2 ring-1 ring-[#006BB6]/40">
            {item.photo_urls[0]&&<Image unoptimized width={320} height={320} src={item.photo_urls[0]}
              alt={item.brand+' '+item.model_name} className="aspect-square w-full rounded-xl object-contain"/>}
            <p className="font-semibold wrap-break-word">{item.brand} {item.model_name}</p>
            <p>{listingSize(item)}</p>
            <p className="font-bold text-[#F58426]">{dollars(item.high_bid_cents??item.price_cents)}</p>
            <div className="flex flex-wrap gap-x-2 gap-y-1 text-xs">
              {item.listing_type==='timed_auction'?<>
                <span className="rounded-full border border-[#F58426]/60 px-2 py-0.5 font-semibold text-[#F58426]">Open for Bids</span>
                <span role="timer" aria-live="off" className="px-1 py-0.5 tabular-nums">{formatStorefrontCountdown(storefrontAuctionSeconds(item.ends_at,now))} left</span>
              </>:<span className="rounded-full border border-[#006BB6] px-2 py-0.5 font-semibold text-sky-300">Buy Now</span>}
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
  </>;
}
