import {z} from 'zod';
import {redirect} from 'next/navigation';
import Feed from './Feed';
import {configured,db,viewer} from '@/lib/server';
import {marketplaceItems,type MarketParams,type MarketQuery} from '@/lib/inventory-feed';
import {listingVariantStock} from '@/lib/listing-variant-stock';
import {storefrontHref} from '@/lib/storefront';
import StorefrontCatalog from '@/app/sellers/[id]/StorefrontCatalog';
import OfficialShopHome from './OfficialShopHome';
import Link from 'next/link';
import {listingFields,type Listing} from '@/lib/market';
import type {SupabaseClient} from '@supabase/supabase-js';
import {sellerCatalogHref,sellerCatalogPage,sellerCatalogPageSize,sellerCatalogWindow,sellerCatalogOptions,sellerCategoryFilter,type SellerCategoryFilter} from '@/lib/seller-catalog-navigation';

const stillAvailable=(end:string|null)=>!end||Date.parse(end)>Date.now();

async function officialShopCatalog(client:SupabaseClient|null,selected:string|null,start:number,end:number,filter:SellerCategoryFilter){
  if(!client)return {catalog:[] as Listing[],failed:true};
  const browse=()=>client.from('sneaker_listings').select(listingFields)
    .eq('is_official',true).eq('status','active').eq('listing_type','buy_now').is('moderated_at',null);
  const grouped=await client.rpc('official_storefront_grouped_listing_ids',{
    p_excluded:selected,p_limit:end-start+1,p_offset:start,
    ...(filter==='all'?{}:{p_footwear_filter:filter}),
  });
  if(filter!=='all'&&grouped.error)return {catalog:[] as Listing[],failed:true};
  if(grouped.error?.code==='PGRST202'||grouped.error?.code==='42883'){
    // Legacy releases remain browseable before the grouped inventory migration.
    const legacy=browse().order('created_at',{ascending:false}).order('id',{ascending:false}).range(start,end);
    if(selected)legacy.neq('id',selected);
    const {data,error}=await legacy;
    return {catalog:(data??[]) as unknown as Listing[],failed:Boolean(error)};
  }
  if(grouped.error)return {catalog:[] as Listing[],failed:true};
  const ids=(grouped.data as {listing_id:string}[]).map(row=>row.listing_id);
  if(!ids.length)return {catalog:[] as Listing[],failed:false};
  const {data,error}=await browse().in('id',ids);
  const entries=new Map(((data??[]) as unknown as Listing[]).map(row=>[row.id,row]));
  return {catalog:ids.flatMap(id=>entries.get(id)??[]),failed:Boolean(error)};
}

export default async function MarketplaceBrowse({params,view}:{params:MarketParams & {footwear?:string;swipe?:string};view:'shop'|'auctions'}){
  const enabled=configured();
  const filter=sellerCategoryFilter(params.footwear);
  const autoSwipe=params.swipe==='1';
  const user=await viewer();
  const selected=z.uuid().safeParse(params.listing);
  const query:MarketQuery={
    selected:selected.success?selected.data:null,
    page:selected.success?1:Math.min(1000000,Math.max(1,Number.parseInt(params.page??'',10)||1)),
    search:typeof params.q==='string'?params.q.trim().slice(0,100):'',
    type:view==='auctions'||params.type==='timed_auction'?'timed_auction':params.type==='buy_now'?'buy_now':'all',
    userId:user?.id??null,
  };
  const client=enabled?await db():null;
  const allOfficial=view==='shop'&&!query.selected&&params.shop==='official';
  let items=client&&!allOfficial?await marketplaceItems(client,query):[];
  if(client&&view==='shop'&&query.selected&&!items.length){
    const siblings=await listingVariantStock(query.selected,true).catch(()=>[]);
    if(siblings[0])items=await marketplaceItems(client,{...query,selected:siblings[0].listing_id});
  }
  if(view==='shop'){
    const item=query.selected?items[0]:undefined;
    if(item?.seller?.username&&item.is_official===false&&stillAvailable(item.ends_at)){
      redirect(sellerCatalogOptions(sellerCatalogHref(storefrontHref(item.seller.username),item.id,1,'featured'),filter,autoSwipe));
    }
    if(allOfficial||client&&item?.is_official&&item.listing_type==='buy_now'){
      const page=sellerCatalogPage(params.page);
      const {start,end}=sellerCatalogWindow(page);
      const {catalog,failed}=await officialShopCatalog(client,item?.id??null,start,end,filter);
      const cards=catalog.slice(0,sellerCatalogPageSize).map(row=>({...row,managed:false}));
      const pageHref=allOfficial?'/marketplace?shop=official':'/marketplace';
      const href=(next:number)=>sellerCatalogOptions(sellerCatalogHref(pageHref,item?.id,next,'catalog'),filter);
      const email=process.env.ADMIN_EMAIL?.trim().toLowerCase();
      const administratorId=email&&user?.email_confirmed_at&&user.email?.toLowerCase()===email?user.id:null;
      const catalogView=<StorefrontCatalog key={[page,filter,autoSwipe,item?.id].join(':')} filter={filter} autoSwipe={autoSwipe} official items={cards} featured={item} selected={Boolean(item)} ownsStore={false} currentHref={pageHref} banner={null}
        userId={user?.id??null} renderedAt={Date.parse(new Date().toISOString())} inventoryFailed={failed}
        previousHref={page>1?href(page-1):null} nextHref={catalog.length>sellerCatalogPageSize?href(page+1):null}/>;
      return <div className="space-y-5">
        <nav aria-label="Shop navigation" className="flex flex-wrap items-center gap-x-4">
          <Link href="/marketplace" className="inline-flex min-h-11 items-center underline">Browse all listings</Link>
          {item&&<Link href={sellerCatalogOptions('/marketplace?shop=official',filter)} className="inline-flex min-h-11 items-center underline">SoldKicks Official shop</Link>}
        </nav>
        {allOfficial
          ?<OfficialShopHome client={client} administratorId={administratorId}>{catalogView}</OfficialShopHome>
          :catalogView}
      </div>;
    }
  }
  return <Feed key={JSON.stringify(query)} initial={items} enabled={enabled} view={view} options={query}/>;
}
