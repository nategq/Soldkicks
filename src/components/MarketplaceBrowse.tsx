import VerifiedBuyerReviews from './VerifiedBuyerReviews';
import {verifiedBuyerReviews} from '@/lib/verified-buyer-review-server';
import {footwearBrowseCategory} from '@/lib/marketplace-browse';
import {productionStorefrontEnabled} from '@/lib/storefront-production-rollout.mjs';
import ShopSizeCategoryFilter from './ShopSizeCategoryFilter';
import {currentVariantListing,groupedStorefrontPage} from '@/lib/preview-variant-storefront';
import {z} from 'zod';
import {redirect} from 'next/navigation';
import Feed from './Feed';
import {configured,db,viewer} from '@/lib/server';
import {homepageBrand,marketplaceItems,type MarketParams,type MarketQuery} from '@/lib/inventory-feed';
import {storefrontHref} from '@/lib/storefront';
import StorefrontCatalog from '@/app/sellers/[id]/StorefrontCatalog';
import OfficialShopHome from './OfficialShopHome';
import Link from 'next/link';
import {listingFields,type Listing} from '@/lib/market';
import {sellerCatalogHref,sellerCatalogPage,sellerCatalogPageSize,sellerCatalogWindow} from '@/lib/seller-catalog-navigation';

const stillAvailable=(end:string|null)=>!end||Date.parse(end)>Date.now();

export default async function MarketplaceBrowse({params,view}:{params:MarketParams;view:'shop'|'auctions'}){
  const enabled=configured();
  const user=await viewer();
  const selected=z.uuid().safeParse(params.listing);
  const brand=homepageBrand(params.brand);
  const query:MarketQuery={
    selected:selected.success?selected.data:null,
    page:selected.success?1:Math.min(1000000,Math.max(1,Number.parseInt(params.page??'',10)||1)),
    search:typeof params.q==='string'?params.q.trim().slice(0,100):'',
    type:view==='auctions'||params.type==='timed_auction'?'timed_auction':params.type==='buy_now'?'buy_now':'all',
    userId:user?.id??null,
    ...(!selected.success&&brand?{brand}:{}),
    ...(!selected.success&&params.budget==='under-150'?{budget:'under-150' as const}:{}),
    ...(!selected.success&&view==='auctions'&&params.sort==='ending'?{sort:'ending' as const}:{}),
  };
  const client=enabled?await db():null;
  const allOfficial=view==='shop'&&!query.selected&&params.shop==='official';
  let items=client&&!allOfficial?await marketplaceItems(client,query):[];
  if(view==='shop'){
    if(client&&query.selected&&!items.length){
      const replacement=await currentVariantListing(client,query.selected);
      if(replacement)items=[replacement];
    }
    const item=query.selected?items[0]:undefined;
    if(item?.seller?.username&&item.is_official===false&&stillAvailable(item.ends_at)){
      redirect(sellerCatalogHref(storefrontHref(item.seller.username),item.id,1,'featured'));
    }
    if(allOfficial||client&&item?.is_official&&item.listing_type==='buy_now'){
      const production=productionStorefrontEnabled();
      const footwear=production?footwearBrowseCategory(params.footwear):'all';
      const page=sellerCatalogPage(params.page);
      const {start,end}=sellerCatalogWindow(page);
      const browse=client?.from('sneaker_listings').select(listingFields)
        .eq('is_official',true).eq('status','active').eq('listing_type','buy_now').is('moderated_at',null);
      if(item)browse?.neq('id',item.id);
      if(footwear==='kids')browse?.eq('footwear_category','kids');
      else if(footwear!=='all')browse?.in('footwear_category',[footwear,'unisex']);
      const reviews=client?verifiedBuyerReviews(client,{official:true}):null;
      const grouped=client?await groupedStorefrontPage(client,{excluded:item?.id??null,offset:start,limit:end-start+1,footwear}):null;
      const official=grouped??await browse?.order('created_at',{ascending:false}).order('id',{ascending:false}).range(start,end);
      const catalog=(official?.data??[]) as unknown as Listing[];
      const cards=catalog.slice(0,sellerCatalogPageSize).map(row=>({...row,managed:false}));
      const pageHref=allOfficial?'/marketplace?shop=official'+(footwear==='all'?'':'&footwear='+footwear):
        '/marketplace'+(footwear==='all'?'':'?footwear='+footwear);
      const href=(next:number)=>sellerCatalogHref(pageHref,item?.id,next,'catalog');
      const email=process.env.ADMIN_EMAIL?.trim().toLowerCase();
      const administratorId=email&&user?.email_confirmed_at&&user.email?.toLowerCase()===email?user.id:null;
      const catalogView=<>{production&&allOfficial&&<ShopSizeCategoryFilter selected={footwear}
        href={category=>'/marketplace?shop=official'+(category==='all'?'':'&footwear='+category)+'#seller-catalog'}/>}<StorefrontCatalog official items={cards} featured={item} selected={Boolean(item)} ownsStore={false} currentHref={'/marketplace'+(footwear==='all'?'':'?footwear='+footwear)} banner={null}
        userId={user?.id??null} renderedAt={Date.parse(new Date().toISOString())} inventoryFailed={!official||Boolean(official.error)}
        previousHref={page>1?href(page-1):null} nextHref={catalog.length>sellerCatalogPageSize?href(page+1):null}/></>;
      return <div className="space-y-5">
        <nav aria-label="Shop navigation" className="flex flex-wrap items-center gap-x-4">
          <Link href="/marketplace" className="inline-flex min-h-11 items-center underline">Browse all listings</Link>
          {item&&<Link href="/marketplace?shop=official" className="inline-flex min-h-11 items-center underline">SoldKicks Official shop</Link>}
        </nav>
        {allOfficial
          ?<OfficialShopHome client={client} administratorId={administratorId}>{catalogView}</OfficialShopHome>
          :catalogView}
        <VerifiedBuyerReviews page={await reviews}/>
      </div>;
    }
  }
  const selectedItem=query.selected?items[0]:undefined;
  const reviews=client&&selectedItem?await verifiedBuyerReviews(client,selectedItem.is_official
    ?{official:true}:{official:false,sellerId:selectedItem.seller_id}):null;
  return <><Feed key={JSON.stringify(query)} initial={items} enabled={enabled} view={view} options={query}/>
    <VerifiedBuyerReviews page={reviews}/>
  </>;
}
