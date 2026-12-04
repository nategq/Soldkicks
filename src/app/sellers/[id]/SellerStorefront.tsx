import {notFound} from 'next/navigation';
import Link from 'next/link';
import {z} from 'zod';
import {configured,db,viewer} from '@/lib/server';
import {listingVariantStock} from '@/lib/listing-variant-stock';
import {listingFields} from '@/lib/market';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import StorefrontCatalog,{type StorefrontFeatured} from './StorefrontCatalog';
import StorefrontLive from './StorefrontLive';
import StorefrontBrand from './StorefrontBrand';
import StorefrontVisit from './StorefrontVisit';
import StorefrontEditor from './StorefrontEditor';
import {storefrontHref,storefrontLivePosition,type StorefrontSettings} from '@/lib/storefront';
import SellerDrawer from '@/components/SellerDrawer';

export type StorefrontSearch={listing?:string;page?:string;view?:string};

export default async function SellerStorefront({id,search,handleRoute=false}:{
  id:string;
  search:StorefrontSearch;
  handleRoute?:boolean;
}){
  if(!configured()||!z.uuid().safeParse(id).success) notFound();
  const {listing:selected,page:pageParam,view}=search;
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
    loadSellerLiveRoom(client,id).catch(()=>null),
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
  if(view==='settings'&&ownsStore){
    const profile=await client.rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>();
    return <section data-browse-page="storefront" className="space-y-5">
      <div className="flex items-center gap-3"><SellerDrawer sellerId={id} active={'/sellers/'+id+'?view=settings'}/><h1>Storefront Settings</h1></div>
      {profile.data?.seller_verified&&seller.customizable
        ?<StorefrontEditor sellerId={id} username={shop.username} bannerUrl={banner} settings={shop}/>
        :<p className="panel">{!seller.customizable||profile.error?'Storefront settings are temporarily unavailable.':<Link href="/profile?view=seller" className="underline">Complete seller verification to customize your storefront.</Link>}</p>}
      <Link href={publicHref} className="underline">View public storefront</Link>
    </section>;
  }
  const page=Math.min(1000000,Math.max(1,Number.parseInt(pageParam??'',10)||1));
  const pageSize=24;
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
    p_seller:id,p_excluded:excluded,p_limit:pageSize+1,p_offset:(page-1)*pageSize,
  });
  let items:StorefrontFeatured[];
  if(grouped.error?.code==='PGRST202'||grouped.error?.code==='42883'){
    const browse=inventory().or(visible).order('created_at',{ascending:false}).order('id',{ascending:false});
    if(excluded) browse.neq('id',excluded);
    const results=await browse.range((page-1)*pageSize,page*pageSize);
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
  const others=items.slice(0,pageSize).map(item=>({
    id:item.id,brand:item.brand,model_name:item.model_name,photo_urls:item.photo_urls,
    listing_group_id:item.listing_group_id,listing_type:item.listing_type,ends_at:item.ends_at,us_size:item.us_size,size_system:item.size_system,
    product_category:item.product_category,footwear_sizing:item.footwear_sizing,apparel_size:item.apparel_size,price_cents:item.price_cents,
    high_bid_cents:item.high_bid_cents,managed:item.storefront_duration_seconds!=null,
  }));
  const pageLink=(next:number)=>{
    const query=new URLSearchParams();
    if(validId.success) query.set('listing',validId.data);
    if(next>1) query.set('page',String(next));
    return currentHref+(query.size?'?'+query:'');
  };
  const reviews=summary.data?.review_count??0;
  return <div data-browse-page="storefront" className="min-w-0 space-y-6">
    {ownsStore&&<div className="flex flex-wrap items-center gap-3">
      <SellerDrawer sellerId={id} active="" hideStudio/>
      {!handleRoute&&<Link className="underline" href={publicHref}>Open public storefront link</Link>}
    </div>}
    {!ownsStore&&<StorefrontVisit sellerId={id}/>}
    <div className={position==='top-banner'?'flex min-w-0 flex-col gap-4':'flex min-w-0 flex-col items-stretch gap-4 md:flex-row md:items-start'}>
      {position==='top-banner'&&<StorefrontLive key={id} sellerId={id} initial={room} banner/>}
      {position==='top-left'&&<StorefrontLive key={id} sellerId={id} initial={room} left/>}
      <div className={position==='top-left'?'order-first min-w-0 flex-1 md:order-none':'min-w-0 flex-1'}>
        <StorefrontBrand shop={shop} username={shop.username} banner={banner}>
          <Link href={'/members/'+encodeURIComponent(shop.username)} className="inline-block underline">
            {reviews>0?`${summary.data?.rating} / 5 · ${reviews} ${reviews===1?'review':'reviews'}`:'No buyer reviews yet'}
          </Link>
        </StorefrontBrand>
      </div>
      {position==='top-right'&&<StorefrontLive key={id} sellerId={id} initial={room}/>}
    </div>
    <StorefrontCatalog items={others} featured={highlighted} selected={Boolean(selected)}
      banner={banner} ownsStore={ownsStore} currentHref={currentHref} userId={user?.id??null} renderedAt={renderedAt}
      previousHref={page>1?pageLink(page-1):null} nextHref={items.length>pageSize?pageLink(page+1):null}/>
  </div>;
}
