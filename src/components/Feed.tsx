'use client';

import {useCallback} from 'react';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {marketPageSize,marketplaceItems,type MarketQuery} from '@/lib/inventory-feed';
import type {Listing} from '@/lib/market';
import ListingCard,{useClock} from './ListingCard';
import useRealtimeRefresh from './useRealtimeRefresh';

export default function Feed({initial,enabled,view,options}:{initial:Listing[];enabled:boolean;view:'shop'|'auctions';options:MarketQuery}){
  const now=useClock();
  const load=useCallback((signal:AbortSignal)=>marketplaceItems(browserDb(),options,signal),[options]);
  const {value:items,failed}=useRealtimeRefresh(initial,enabled,load);
  const {selected,search,type,page,userId,brand,budget,sort}=options;
  const base=view==='shop'?'/marketplace':'/auctions';
  const link=(next:number,nextType=type)=>{
    const params=new URLSearchParams();
    if(search) params.set('q',search);
    if(brand) params.set('brand',brand);
    if(budget) params.set('budget',budget);
    if(sort) params.set('sort',sort);
    if(view==='shop'&&nextType!=='all') params.set('type',nextType);
    if(next>1) params.set('page',String(next));
    return base+(params.size?'?'+params:'');
  };
  return <section id="sneaker-feed" className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <h2>{sort==='ending'?'Auctions Ending Soon':view==='auctions'?'Auctions':brand?brand+' Listings':budget?'Listings Under $150':'Sneakers & Streetwear'}</h2>
      {selected?<Link href={base} className="underline">Browse all listings</Link>:
        <form action={base} className="flex items-end gap-2">
          {brand&&<input type="hidden" name="brand" value={brand}/>}
          {budget&&<input type="hidden" name="budget" value={budget}/>}
          {sort&&<input type="hidden" name="sort" value={sort}/>}
          {view==='shop'&&type!=='all'&&<input type="hidden" name="type" value={type}/>}
          <label>Search the marketplace<input type="search" name="q" defaultValue={search} maxLength={100} placeholder="Brand, model, or SKU"/></label>
          <button>Search</button>
        </form>}
    </div>
    {view==='shop'&&!selected&&<nav aria-label="Listing type" className="flex flex-wrap gap-2">
      {([['all','All'],['buy_now','Buy Now'],['timed_auction','Timed Auctions']] as const).map(([key,label])=>
        <Link key={key} href={link(1,key)} className={'button '+(type===key?'primary':'')} aria-current={type===key?'page':undefined}>{label}</Link>)}
    </nav>}
    {(brand||budget||sort)&&<Link className="inline-flex min-h-11 items-center underline" href={base}>Clear filters</Link>}
    {view==='auctions'&&!selected&&!sort&&<Link className="button min-h-11" href="/auctions?sort=ending">Ending Soon</Link>}
    {failed&&<p role="status">Inventory could not refresh. Retrying automatically.</p>}
    {!items.length?<p className="panel muted">No listings match this view.</p>:<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.slice(0,marketPageSize).map(item=><ListingCard key={item.id} item={item} userId={userId} now={now} saveHref={base+'?listing='+encodeURIComponent(item.id)}/>)}
    </div>}
    {!selected&&(page>1||items.length>marketPageSize)&&<nav aria-label="Marketplace pages" className="flex flex-wrap gap-3">
      {page>1&&<Link className="button" href={link(page-1)}>Previous page</Link>}
      {items.length>marketPageSize&&<Link className="button" href={link(page+1)}>Next page</Link>}
    </nav>}
  </section>;
}
