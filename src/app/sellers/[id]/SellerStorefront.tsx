import {notFound} from 'next/navigation';
import Link from 'next/link';
import {z} from 'zod';
import {configured,db,viewer} from '@/lib/server';
import {listingVariantStock} from '@/lib/listing-variant-stock';
import {listingFields} from '@/lib/market';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import StorefrontCatalog,{type StorefrontFeatured} from './StorefrontCatalog';
import StorefrontLive from './StorefrontLive';
import StorefrontBrand,{StorefrontHomeGrid} from './StorefrontBrand';
import StorefrontVisit from './StorefrontVisit';
import StorefrontEditor from './StorefrontEditor';
import {storefrontHref,storefrontLivePosition,type StorefrontSettings} from '@/lib/storefront';
import {sellerCatalogHref,sellerCatalogPage,sellerCatalogPageSize,sellerCatalogWindow,sellerCatalogOptions,sellerCategoryFilter} from '@/lib/seller-catalog-navigation';
import FavoriteSellerButton from '@/components/FavoriteSellerButton';
import SellerDrawer from '@/components/SellerDrawer';

export type StorefrontSearch={listing?:string;page?:string;view?:string;from?:string;footwear?:string;swipe?:string};

export default async function SellerStorefront({id,search,handleRoute=false}:{
  id:string;
  search:StorefrontSearch;
  handleRoute?:boolean;
}){
  if(!configured()||!z.uuid().safeParse(id).success) notFound();
  const {listing:selected,page:pageParam,view,from}=search;
  const client=await db();
  const shopProfile=async()=>{
    const profile=await client.from('marketplace_profiles')
      .select('username,bio,store_name,store_tagline,store_accent,store_banner_path').eq('id',id)
      .maybeSingle<StorefrontSettings&{username:string}>();
    if(profile.error?.code!=='42703') return {...profile,customizable:true};
    const legacy=await client.from('marketplace_profiles').select('username,bio').eq('id',id).maybeSingle();
    return {...legacy,customizable:false,data:legacy.data&&{
      ...legacy.data,store_name:null,store_tagline:null,store_accent:null,store_banner_path:null,
    }};
  };
  const [seller,summary,user,room,layout]=await Promise.all([
    shopProfile(),
    client.rpc('seller_rating_summary',{p_seller:id}).single<{rating:number|null;review_count:number}>(),
    viewer(),
    !selected&&view!=='settings'?loadSellerLiveRoom(client,id).catch(()=>null):null,
    client.from('marketplace_profiles').select('store_live_position').eq('id',id).maybeSingle<{store_live_position:unknown}>(),
  ]);
  if(seller.error||summary.error) throw seller.error||summary.error;
  if(!seller.data) notFound();

  const shop=seller.data;
  const position=storefrontLivePosition(layout.data?.store_live_position);
  const publicHref=storefrontHref(shop.username);
  const currentHref=handleRoute?publicHref:'/sellers/'+id;
  const banner=shop.store_banner_path?client.storage.from('sneaker-photos').getPublicUrl(shop.store_banner_path).data.publicUrl:null;
  const now=new Date().toISOString();
  const renderedAt=Date.parse(now);
  const ownsStore=user?.id===id;
  const profile=ownsStore&&(view==='settings'||!selected)&&seller.customizable
    ?await client.rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>()
    :null;
  const canEdit=Boolean(profile?.data?.seller_verified);
  const favorite=user&&!ownsStore&&!selected?await client.from('buyer_seller_affinity')
    .select('favorite_since').eq('seller_id',id).maybeSingle<{favorite_since:string|null}>():null;
  if(view==='settings'&&ownsStore){
    return <section data-browse-page="storefront" className="space-y-5">
      <div className="flex items-center gap-3"><SellerDrawer sellerId={id} active={'/sellers/'+id+'?view=settings'}/><h1>Storefront Settings</h1></div>
      {canEdit
        ?<StorefrontEditor sellerId={id} username={shop.username} bannerUrl={banner} settings={shop} livePosition={position} layoutAvailable={!layout.error} officialPreview={from==='official'}/>
        :<p className="panel">{!seller.customizable||profile?.error?'Storefront settings are temporarily unavailable.':<Link href="/profile?view=seller" className="underline">Complete seller verification to customize your storefront.</Link>}</p>}
      <Link href={from==='official'?'/marketplace?shop=official':publicHref} className="underline">View public storefront</Link>
    </section>;
  }
  const page=sellerCatalogPage(pageParam);
  const filter=sellerCategoryFilter(search.footwear);
  const autoSwipe=search.swipe==='1';
  const {start,end}=sellerCatalogWindow(page);
  const inventory=()=>client.from('sneaker_listings').select(listingFields)
    .eq('seller_id',id).eq('is_official',false).eq('status','active').in('listing_type',['buy_now','timed_auction'])
    .or('storefront_starts_at.is.null,storefront_starts_at.lte.'+now);
  const visible='listing_type.eq.buy_now,and(listing_type.eq.timed_auction,ends_at.gt.'+now+')';
  const privateLegacyWinner=user&&!ownsStore
    ?',and(listing_type.eq.timed_auction,storefront_duration_seconds.is.null,high_bidder_id.eq.'+user.id+')'
    :'';
  const validId=z.uuid().safeParse(selected);
  const requested=validId.success?validId.data:null;
  let featured=requested?await inventory().eq('id',requested).or(visible+privateLegacyWinner).maybeSingle():null;
  if(featured?.error)throw featured.error;
  if(requested&&!featured?.data){
    const siblings=await listingVariantStock(requested,true).catch(()=>[]);
    if(siblings[0]) featured=await inventory().eq('id',siblings[0].listing_id).or(visible).maybeSingle();
  }
  if(featured?.error)throw featured.error;
  const highlighted=featured?.data as unknown as StorefrontFeatured|undefined;
  const excluded=highlighted?.id??requested;
  const grouped=await client.rpc('seller_storefront_grouped_listing_ids',{
    p_seller:id,p_excluded:excluded,p_limit:sellerCatalogPageSize+1,p_offset:start,
    ...(filter==='all'?{}:{p_footwear_filter:filter}),
  });
  let items:StorefrontFeatured[];
  let inventoryFailed=false;
  if(filter!=='all'&&grouped.error){
    items=[];
    inventoryFailed=true;
  }else if(grouped.error?.code==='PGRST202'||grouped.error?.code==='42883'){
    const browse=inventory().or(visible).order('created_at',{ascending:false}).order('id',{ascending:false});
    if(excluded) browse.neq('id',excluded);
    const results=await browse.range(start,end);
    if(results.error)throw results.error;
    items=results.data as unknown as StorefrontFeatured[];
  }else{
    if(grouped.error) throw grouped.error;
    const ids=(grouped.data as {listing_id:string}[]).map(row=>row.listing_id);
    const results=ids.length?await inventory().or(visible).in('id',ids):null;
    if(results?.error)throw results.error;
    const entries=(results?.data??[]) as unknown as StorefrontFeatured[];
    const byId=new Map(entries.map(item=>[item.id,item]));
    items=ids.flatMap(itemId=>byId.get(itemId)??[]);
  }
  const others=items.slice(0,sellerCatalogPageSize).map(item=>({
    id:item.id,brand:item.brand,model_name:item.model_name,photo_urls:item.photo_urls,
    listing_group_id:item.listing_group_id,listing_type:item.listing_type,ends_at:item.ends_at,us_size:item.us_size,size_system:item.size_system,
    product_category:item.product_category,footwear_sizing:item.footwear_sizing,footwear_category:item.footwear_category,apparel_size:item.apparel_size,price_cents:item.price_cents,
    high_bid_cents:item.high_bid_cents,condition:item.condition,style_code_sku:item.style_code_sku,managed:item.storefront_duration_seconds!=null,
  }));
  const pageLink=(next:number)=>sellerCatalogOptions(sellerCatalogHref(currentHref,highlighted?.id??requested,next,'catalog'),filter);
  const reviews=summary.data?.review_count??0;
  const catalog=<StorefrontCatalog key={[page,filter,autoSwipe,highlighted?.id??requested].join(':')} filter={filter} autoSwipe={autoSwipe} inventoryFailed={inventoryFailed} items={others} featured={highlighted} selected={Boolean(selected)}
    banner={banner} ownsStore={ownsStore} currentHref={currentHref} userId={user?.id??null} renderedAt={renderedAt}
    previousHref={page>1?pageLink(page-1):null} nextHref={items.length>sellerCatalogPageSize?pageLink(page+1):null}/>;
  return <div data-browse-page="storefront" className="min-w-0 space-y-6">
    {ownsStore&&<div className="flex flex-wrap items-center gap-3">
      <SellerDrawer sellerId={id} active="" hideStudio/>
      {!handleRoute&&<Link className="underline" href={publicHref}>Open public storefront link</Link>}
    </div>}
    {!ownsStore&&<StorefrontVisit sellerId={id} rememberForBuyer={Boolean(user&&!selected)}/>}
    {selected?<>
      <Link className="button min-h-11" href={sellerCatalogOptions(publicHref,filter)}>Back to {shop.store_name||'@'+shop.username} storefront</Link>
      {catalog}
    </>:<>
      <StorefrontBrand shop={shop} username={shop.username} banner={banner}>
        <Link href={'/members/'+encodeURIComponent(shop.username)} className="inline-block text-sm underline">
          {reviews>0?`${summary.data?.rating} / 5 · ${reviews} ${reviews===1?'review':'reviews'}`:'No buyer reviews yet'}
        </Link>
        {favorite&&!favorite.error&&<FavoriteSellerButton sellerId={id} initial={Boolean(favorite.data?.favorite_since)} storeName={shop.store_name||'@'+shop.username}/>}
        {canEdit&&<Link className="button min-h-11" href={currentHref+'?view=settings'}>Edit shop</Link>}
      </StorefrontBrand>
      <StorefrontHomeGrid position={position} live={<StorefrontLive key={id} sellerId={id} initial={room} banner={position==='top-banner'}/>}>{catalog}</StorefrontHomeGrid>
    </>}
  </div>;
}
