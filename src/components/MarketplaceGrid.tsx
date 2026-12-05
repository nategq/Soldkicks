'use client';

import {useCallback} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {
  footwearBrowseCategories,loadMarketplaceCards,marketplaceHref,marketplacePreviewSize,marketplaceResultsSize,type BrowseItem,type BrowseOptions,
} from '@/lib/marketplace-browse';
import {dollars} from '@/lib/market';
import LocalizedListingSize from './LocalizedListingSize';
import {storefrontHref} from '@/lib/storefront';
import AdminRemoveListing from './AdminListingModeration';
import useRealtimeRefresh from './useRealtimeRefresh';

export default function MarketplaceGrid({initial,options,enabled,initialFailed=false}:{
  initial:BrowseItem[];options:BrowseOptions;enabled:boolean;initialFailed?:boolean;
}){
  const {tab,type,category,search,page}=options;
  const load=useCallback((signal:AbortSignal)=>loadMarketplaceCards(browserDb(),options,signal),[options]);
  const {value:items,failed}=useRealtimeRefresh(initial,enabled,load);
  const showError=failed||initialFailed&&items===initial;
  const preview=tab==='all';
  const limit=preview?marketplacePreviewSize:marketplaceResultsSize;
  const label=category==='streetwear'?'Streetwear':'Sneakers';
  const itemHref=(item:BrowseItem)=>{
    const base=item.is_official||!item.seller?'/marketplace':storefrontHref(item.seller.username);
    return base+'?listing='+encodeURIComponent(item.id);
  };
  const listingType=(next:BrowseOptions['type'])=>marketplaceHref({...options,type:next,page:1});
  return <section id="sneaker-feed" className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>{label} for Sale</h2>
      {preview&&<Link href={marketplaceHref({...options,tab:'sneakers'})} className="button min-h-11">
        See More {label} <span className="ml-1" aria-hidden="true">→</span>
      </Link>}
    </div>
    {preview?<Link className="inline-flex min-h-11 items-center text-sm underline decoration-[#006BB6] underline-offset-4 hover:decoration-[#F58426]"
      href={marketplaceHref({tab:'sneakers',category:category==='streetwear'?'sneakers':'streetwear'})}>
      {category==='streetwear'?'Shop Sneakers':'Shop Streetwear'}
    </Link>:<>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <nav aria-label="Product category" className="flex flex-wrap gap-2">
          {(['sneakers','streetwear'] as const).map(key=><Link key={key}
            className={'button min-h-11 '+(category===key?'primary':'')}
            aria-current={category===key?'page':undefined} href={marketplaceHref({...options,category:key,page:1})}>
            {key==='sneakers'?'Sneakers':'Streetwear'}
          </Link>)}
        </nav>
        <form action="/marketplace" className="flex w-full min-w-0 items-end gap-2 sm:w-auto">
          <input type="hidden" name="tab" value="sneakers"/>
          {category==='streetwear'&&<input type="hidden" name="category" value="streetwear"/>}
          {options.footwear&&options.footwear!=='all'&&category==='sneakers'&&<input type="hidden" name="footwear" value={options.footwear}/>}
          {type!=='all'&&<input type="hidden" name="type" value={type}/>}
          <label className="min-w-0 flex-1">Search {label.toLowerCase()}
            <input type="search" name="q" defaultValue={search} maxLength={100} placeholder="Brand, model, or SKU"/>
          </label>
          <button type="submit" className="min-h-11">Search</button>
        </form>
      </div>
      {options.productionCategories&&category==='sneakers'&&<nav aria-label="Footwear sizing category" className="flex flex-wrap gap-2">
        {footwearBrowseCategories.map(([key,title])=><Link key={key} href={marketplaceHref({...options,footwear:key,page:1})}
          className={'button min-h-11 '+(options.footwear===key?'primary':'')} aria-current={options.footwear===key?'page':undefined}>{title}</Link>)}
      </nav>}
      <nav aria-label="Listing type" className="flex flex-wrap gap-2">
        {([['all','All listings'],['buy_now','Buy Now'],['timed_auction','Timed Auctions']] as const).map(([key,title])=>
          <Link key={key} href={listingType(key)} className={'button min-h-11 '+(type===key?'primary':'')} aria-current={type===key?'page':undefined}>{title}</Link>)}
      </nav>
    </>}
    {showError&&<p role="status">Listings could not refresh. Retrying automatically.</p>}
    {items.length?<ul aria-label={label+' listings'}
      className={'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 '+(preview?'xl:grid-cols-6':'xl:grid-cols-5')}>
      {items.slice(0,limit).map(item=><li key={item.id} className="min-w-0">
        <article className="h-full overflow-hidden rounded-xl border border-[#006BB6]/50 bg-zinc-950 hover:border-[#F58426]">
          <Link href={itemHref(item)} prefetch={false} className="block">
            {item.photo_urls[0]?<Image unoptimized width={320} height={320} src={item.photo_urls[0]} alt=""
              className="aspect-square w-full object-cover" loading="lazy"/>:<div aria-hidden="true" className="aspect-square bg-zinc-800"/>}
            <div className="space-y-1 px-2.5 pt-2.5">
              <h3 className="wrap-break-word text-sm font-bold leading-snug">{item.brand} {item.model_name}</h3>
              <p className="muted text-xs"><LocalizedListingSize item={item}/>{item.listing_type==='timed_auction'?' · Timed auction':''}</p>
              <p className="font-black tabular-nums text-[#F58426]">{dollars(item.high_bid_cents??item.price_cents)}</p>
            </div>
          </Link>
          {item.is_official?<p className="muted px-2.5 pb-2.5 text-xs">SoldKicks Official</p>:
            item.seller?<Link href={storefrontHref(item.seller.username)} prefetch={false} className="muted inline-block max-w-full wrap-break-word px-2.5 pb-2.5 text-xs underline">@{item.seller.username}</Link>:
            <p className="muted px-2.5 pb-2.5 text-xs">Seller</p>}
          <AdminRemoveListing listingId={item.id} compact showEnd={item.listing_type==='timed_auction'}/>
        </article>
      </li>)}
    </ul>:!showError&&<p className="panel muted">No {label.toLowerCase()} match this view.</p>}
    {!preview&&(page>1||items.length>limit)&&<nav aria-label="Marketplace pages" className="flex flex-wrap gap-3">
      {page>1&&<Link className="button min-h-11" href={marketplaceHref({...options,page:page-1})}>Previous page</Link>}
      {items.length>limit&&page<4000&&<Link className="button min-h-11" href={marketplaceHref({...options,page:page+1})}>See More {label}</Link>}
    </nav>}
  </section>;
}
