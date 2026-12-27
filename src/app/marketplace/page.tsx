import {marketSeo} from '@/lib/sneaker-search-metadata';
import Link from 'next/link';
import {redirect} from 'next/navigation';
import {sellerShopHandle} from '@/lib/storefront-boutique';
import {storefrontHref} from '@/lib/storefront';
import controls from '@/components/MarketplaceControls.module.css';
import {homepageBrand} from '@/lib/inventory-feed';
import {withCardDetails} from '@/lib/listing-card-data';
import {z} from 'zod';
import LiveFeed from '@/components/LiveFeed';
import MarketplaceBrowse from '@/components/MarketplaceBrowse';
import MarketplaceGrid from '@/components/MarketplaceGrid';
import {liveDirectoryPageSize,loadLiveFeed,marketplaceLivePreviewSize,type LiveFeedPage} from '@/lib/live-feed';
import {footwearBrowseCategory,loadMarketplaceCards,marketplaceHref,parseMarketplaceParams,type BrowseItem,type MarketplaceParams} from '@/lib/marketplace-browse';
import {productionStorefrontEnabled} from '@/lib/storefront-production-rollout.mjs';
import {marketplaceServerSearchEnabled} from '@/lib/homepage-brand-links.mjs';
import {configured,db} from '@/lib/server';

export async function generateMetadata({searchParams}:{searchParams:Promise<MarketplaceParams>}){return marketSeo(await searchParams);}

export default async function Browse({searchParams}:{searchParams:Promise<MarketplaceParams>}){
  const params=await searchParams;
  const sellerHandle=sellerShopHandle(params.shop);
  const publicSeller=await (async()=>{
    if(!sellerHandle||!configured())return null;
    const client=await db();
    const {data}=await client.from('marketplace_profiles').select('username')
      .ilike('username',sellerHandle.replaceAll('_','\\_')).maybeSingle();
    return data?.username??null;
  })();
  if(publicSeller){
    const listing=z.uuid().safeParse(params.listing);
    const search=new URLSearchParams();
    if(listing.success)search.set('listing',listing.data);
    if(typeof params.page==='string'&&/^[1-9]\d{0,4}$/.test(params.page))search.set('page',params.page);
    const footwear=footwearBrowseCategory(params.footwear);
    if(footwear!=='all')search.set('footwear',footwear);
    redirect(storefrontHref(publicSeller)+(search.size?'?'+search:''));
  }
  const serverSearch=marketplaceServerSearchEnabled();
  // With server search on, homepage brand links carry tab=sneakers and go
  // through full-catalog search; every other shape keeps the legacy view.
  if(z.uuid().safeParse(params.listing).success||params.shop==='official'||(homepageBrand(params.brand)&&!(serverSearch&&params.tab==='sneakers'))||params.budget==='under-150'){
    return <div data-browse-page="marketplace"><MarketplaceBrowse params={params} view="shop"/></div>;
  }
  const options={...parseMarketplaceParams(params,productionStorefrontEnabled()),...(serverSearch?{serverSearch:true}:{})};
  const showLive=options.tab!=='sneakers';
  const showListings=options.tab!=='live';
  const enabled=configured();
  let rooms:LiveFeedPage={rooms:[],next:null};
  let items:BrowseItem[]=[];
  let roomsError=false;
  let listingsError=false;
  if(enabled){
    const client=await db();
    const [live,listings]=await Promise.allSettled([
      showLive?loadLiveFeed(client,null,undefined,options.tab==='live'?liveDirectoryPageSize:marketplaceLivePreviewSize,'host'):rooms,
      showListings?loadMarketplaceCards(client,options).then(rows=>withCardDetails(client,rows)):items,
    ]);
    if(live.status==='fulfilled') rooms=live.value;
    else roomsError=true;
    if(listings.status==='fulfilled') items=listings.value;
    else listingsError=true;
  }

  return <div data-browse-page="marketplace" className="min-w-0 space-y-4 sm:space-y-6">
    <div className={controls.heading}>
      <h1>Marketplace</h1>
      <nav aria-label="Marketplace view" className={controls.tabs}>
        {([['all','All'],['live','Live'],['sneakers','Sneakers']] as const).map(([key,label])=><Link
          key={key} href={marketplaceHref({tab:key})} aria-current={options.tab===key?'page':undefined}
          className={'button min-h-11 '+(options.tab===key?'primary':'')}>{label}</Link>)}
      </nav>
    </div>
    {!enabled&&<p className="panel muted">The marketplace is waiting for its database connection.</p>}
    {showListings&&<MarketplaceGrid key={JSON.stringify(options)} initial={items}
      options={options} enabled={enabled} initialFailed={listingsError}/>}
    {showLive&&<div className="min-w-0 space-y-2">
      <LiveFeed key={options.tab} initial={rooms} enabled={enabled} initialFailed={roomsError}
        presentation={options.tab==='live'?'hosts-directory':'hosts-row'} directoryHref={marketplaceHref({tab:'live'})}/>
    </div>}
  </div>;
}
