'use client';

import {useCallback} from 'react';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {marketPageSize,marketplaceItems,type MarketQuery} from '@/lib/inventory-feed';
import type {BuyableVariant} from '@/lib/buyer-listing-variants';
import type {Listing} from '@/lib/market';
import ListingCard,{useClock} from './ListingCard';
import useRealtimeRefresh from './useRealtimeRefresh';

export default function Feed({initial,enabled,view,options}:{initial:Listing[];enabled:boolean;view:'shop'|'auctions';options:MarketQuery}){
  const now=useClock();
  const load=useCallback(async (signal:AbortSignal)=>{
    const client=browserDb();
    const items=await marketplaceItems(client,options,signal);
    if(view!=='shop'||!options.selected||items.length)return items;
    const response=await fetch('/api/listings/variants?listing='+encodeURIComponent(options.selected),{signal,cache:'no-store'});
    if(!response.ok)return items;
    const {options:siblings}=await response.json() as {options:BuyableVariant[]};
    return siblings[0]?marketplaceItems(client,{...options,selected:siblings[0].listing_id},signal):items;
  },[options,view]);
  const {value:items,failed}=useRealtimeRefresh(initial,enabled,load);
  const {selected,search,type,page,userId}=options;
  const base=view==='shop'?'/marketplace':'/auctions';
  const link=(next:number,nextType=type)=>{
    const params=new URLSearchParams();
    if(search) params.set('q',search);
    if(view==='shop'&&nextType!=='all') params.set('type',nextType);
    if(next>1) params.set('page',String(next));
    return base+(params.size?'?'+params:'');
  };
  return <section id="sneaker-feed" className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <h2>{view==='auctions'?'Auctions':'Sneakers & Streetwear'}</h2>
      {selected?<Link href={base} className="underline">Browse all listings</Link>:
        <form action={base} className="flex items-end gap-2">
          {view==='shop'&&type!=='all'&&<input type="hidden" name="type" value={type}/>}
          <label>Search the marketplace<input type="search" name="q" defaultValue={search} maxLength={100} placeholder="Brand, model, or SKU"/></label>
          <button>Search</button>
        </form>}
    </div>
    {view==='shop'&&!selected&&<nav aria-label="Listing type" className="flex flex-wrap gap-2">
      {([['all','All'],['buy_now','Buy Now'],['timed_auction','Timed Auctions']] as const).map(([key,label])=>
        <Link key={key} href={link(1,key)} className={'button '+(type===key?'primary':'')} aria-current={type===key?'page':undefined}>{label}</Link>)}
    </nav>}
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
