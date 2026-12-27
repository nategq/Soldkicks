'use client';

import {useCallback,useId,useMemo,useState} from 'react';
import controls from './MarketplaceControls.module.css';
import ProductPreviewCard from './ProductPreviewCard';
import {cardDetailText,withCardDetails} from '@/lib/listing-card-data';
import Link from 'next/link';
import {browserDb} from '@/lib/browser';
import {
  footwearBrowseCategories,loadMarketplaceCards,marketplaceHref,marketplacePreviewSize,marketplaceResultsSize,type BrowseItem,type BrowseOptions,
} from '@/lib/marketplace-browse';
import {dollars} from '@/lib/market';
import {applyMarketplaceFilters,marketplaceFilterOptions,marketplaceSorts} from '@/lib/marketplace-filters.mjs';
import LocalizedListingSize from './LocalizedListingSize';
import {storefrontHref} from '@/lib/storefront';
import AdminRemoveListing from './AdminListingModeration';
import SellerBadges from './SellerBadges';
import useRealtimeRefresh from './useRealtimeRefresh';

export default function MarketplaceGrid({initial,options,enabled,initialFailed=false}:{
  initial:BrowseItem[];options:BrowseOptions;enabled:boolean;initialFailed?:boolean;
}){
  const {tab,type,category,search,page}=options;
  const [filterOpen,setFilterOpen]=useState(false);
  const [brand,setBrand]=useState('all');
  const [size,setSize]=useState('all');
  const [condition,setCondition]=useState('all');
  const [maxPrice,setMaxPrice]=useState('all');
  const [sort,setSort]=useState('featured');
  const filterId=useId();
  const activeFilters=[category==='streetwear'?'Streetwear':null,
    options.productionCategories&&category==='sneakers'&&options.footwear&&options.footwear!=='all'
      ?footwearBrowseCategories.find(([key])=>key===options.footwear)?.[1]:null,
    type==='buy_now'?'Buy Now':type==='timed_auction'?'Timed Auctions':null].filter(Boolean);
  const load=useCallback(async (signal:AbortSignal)=>{
    const client=browserDb();
    return withCardDetails(client,await loadMarketplaceCards(client,options,signal),signal);
  },[options]);
  const {value:items,failed}=useRealtimeRefresh(initial,enabled,load);
  const showError=failed||initialFailed&&items===initial;
  const filterOptions=useMemo(()=>marketplaceFilterOptions(items),[items]);
  const visibleItems=useMemo(()=>applyMarketplaceFilters(items,{
    brand,size,condition,sort,
    maxPriceCents:maxPrice==='all'?null:Number(maxPrice)*100,
  }),[items,brand,size,condition,sort,maxPrice]);
  const refinementCount=[brand!=='all',size!=='all',condition!=='all',maxPrice!=='all',sort!=='featured'].filter(Boolean).length;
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
      <div className={controls.browseControls}>
        <div className={controls.toolbar}>
          <form action="/marketplace" className={controls.search}>
            <input type="hidden" name="tab" value="sneakers"/>
            {category==='streetwear'&&<input type="hidden" name="category" value="streetwear"/>}
            {options.footwear&&options.footwear!=='all'&&category==='sneakers'&&<input type="hidden" name="footwear" value={options.footwear}/>}
            {type!=='all'&&<input type="hidden" name="type" value={type}/>}
            <label className="sr-only" htmlFor={filterId+'-search'}>Search {label.toLowerCase()}</label>
            <input id={filterId+'-search'} type="search" name="q" defaultValue={search} maxLength={100} placeholder="Brand, model, or SKU"/>
            <button type="submit" className="min-h-11">Search</button>
          </form>
          <button type="button" className={controls.filterButton} aria-expanded={filterOpen} aria-controls={filterId}
            onClick={()=>setFilterOpen(open=>!open)}>
            Filters{(activeFilters.length+refinementCount)>0&&<span aria-hidden="true" className={controls.count}>{activeFilters.length+refinementCount}</span>}
          </button>
        </div>
        {activeFilters.length>0&&<p className={controls.filterStatus} title={activeFilters.join(' · ')}>{activeFilters.join(' · ')}</p>}
        <div className={controls.filterPanel} id={filterId} hidden={!filterOpen}>
          <div className={controls.filterGroup}>
            <p>Category</p>
            <nav aria-label="Product category" className={controls.choices}>
              {(['sneakers','streetwear'] as const).map(key=><Link key={key}
                className={'button min-h-11 '+(category===key?'primary':'')}
                aria-current={category===key?'page':undefined} href={marketplaceHref({...options,category:key,page:1})}>
                {key==='sneakers'?'Sneakers':'Streetwear'}
              </Link>)}
            </nav>
          </div>
          {options.productionCategories&&category==='sneakers'&&<div className={controls.filterGroup}>
            <p>Size group</p>
            <nav aria-label="Footwear sizing category" className={controls.choices}>
              {footwearBrowseCategories.map(([key,title])=><Link key={key} href={marketplaceHref({...options,footwear:key,page:1})}
                className={'button min-h-11 '+(options.footwear===key?'primary':'')} aria-current={options.footwear===key?'page':undefined}>{title}</Link>)}
            </nav>
          </div>}
          <div className={controls.filterGroup}>
            <p>Listing type</p>
            <nav aria-label="Listing type" className={controls.choices}>
              {([['all','All listings'],['buy_now','Buy Now'],['timed_auction','Timed Auctions']] as const).map(([key,title])=>
                <Link key={key} href={listingType(key)} className={'button min-h-11 '+(type===key?'primary':'')} aria-current={type===key?'page':undefined}>{title}</Link>)}
            </nav>
          </div>
          <div className={controls.filterGroup}>
            <p>Refine these results</p>
            <div className={controls.choices}>
              <label>Brand
                <select value={brand} onChange={event=>setBrand(event.target.value)} className="min-h-11">
                  <option value="all">All brands</option>
                  {filterOptions.brands.map(value=><option key={value} value={value}>{value}</option>)}
                </select>
              </label>
              <label>US size
                <select value={size} onChange={event=>setSize(event.target.value)} className="min-h-11">
                  <option value="all">All sizes</option>
                  {filterOptions.sizes.map(value=><option key={value} value={value}>{value}</option>)}
                </select>
              </label>
              {filterOptions.conditions.length>0&&<label>Condition
                <select value={condition} onChange={event=>setCondition(event.target.value)} className="min-h-11">
                  <option value="all">Any condition</option>
                  {filterOptions.conditions.map(value=><option key={value} value={value}>{value}</option>)}
                </select>
              </label>}
              <label>Max price
                <select value={maxPrice} onChange={event=>setMaxPrice(event.target.value)} className="min-h-11">
                  <option value="all">Any price</option>
                  {[100,150,200,300,500].map(value=><option key={value} value={value}>Under ${value}</option>)}
                </select>
              </label>
              <label>Sort
                <select value={sort} onChange={event=>setSort(event.target.value)} className="min-h-11">
                  {marketplaceSorts.map(([value,title])=><option key={value} value={value}>{title}</option>)}
                </select>
              </label>
            </div>
          </div>
        </div>
      </div>
    </>}
    {showError&&<p role="status">Listings could not refresh. Retrying automatically.</p>}
    {visibleItems.length?<ul aria-label={label+' listings'}
      className={'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 '+(preview?'xl:grid-cols-6':'xl:grid-cols-5')}>
      {visibleItems.slice(0,limit).map(item=><li key={item.id} className="flex min-w-0 flex-col">
        <ProductPreviewCard href={itemHref(item)} title={item.brand+' '+item.model_name} photo={item.photo_urls[0]}
          details={[cardDetailText(item),item.seller?'@'+item.seller.username:null].filter(Boolean).join(' · ')}
          metadata={<>{cardDetailText(item)&&<>{cardDetailText(item)} · </>}<LocalizedListingSize item={item}/>
            {!item.is_official&&item.seller&&<> · <Link href={storefrontHref(item.seller.username)} prefetch={false}
              className="relative z-10 underline">@{item.seller.username}</Link></>}</>}
          price={dollars(item.high_bid_cents??item.price_cents)} timed={item.listing_type==='timed_auction'}
          badges={item.is_official?<SellerBadges badges={['official']}/>:undefined}
          status={item.listing_type==='live_auction'?'Live Auction':item.listing_type==='timed_auction'?'Timed Auction':item.is_official?'Buy Now · Official':'Buy Now'}/>
        <AdminRemoveListing listingId={item.id} compact showEnd={item.listing_type==='timed_auction'}/>
      </li>)}
    </ul>:!showError&&<p className="panel muted">No {label.toLowerCase()} match this view. Try clearing a filter.</p>}
    {!preview&&(page>1||items.length>limit)&&<nav aria-label="Marketplace pages" className="flex flex-wrap gap-3">
      {page>1&&<Link className="button min-h-11" href={marketplaceHref({...options,page:page-1})}>Previous page</Link>}
      {items.length>limit&&page<4000&&<Link className="button min-h-11" href={marketplaceHref({...options,page:page+1})}>See More {label}</Link>}
    </nav>}
  </section>;
}
