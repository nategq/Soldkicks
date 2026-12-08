import {footwearBrowseCategory} from '@/lib/marketplace-browse';
import {productionStorefrontEnabled} from '@/lib/storefront-production-rollout.mjs';
import ShopSizeCategoryFilter from '@/components/ShopSizeCategoryFilter';
import {currentVariantListing,groupedStorefrontPage} from '@/lib/preview-variant-storefront';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import FavoriteSellerButton from '@/components/FavoriteSellerButton';
import {notFound} from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import type {CSSProperties} from 'react';
import {boutiqueColor,boutiqueLayout,ownedStorefrontAsset,type BoutiqueSettings} from '@/lib/storefront-boutique';
import styles from './StorefrontHome.module.css';
import {z} from 'zod';
import {admin,configured,db,viewer} from '@/lib/server';
import {unstable_noStore as noStore} from 'next/cache';
import {storefrontContactAddress,storefrontMailActive,storefrontMailto,type StorefrontContact,type StorefrontContactSettings} from '@/lib/storefront-contact';
import StorefrontContactEditor from './StorefrontContactEditor';
import {listingFields} from '@/lib/market';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import StorefrontCatalog,{type StorefrontFeatured} from './StorefrontCatalog';
import StorefrontLive from './StorefrontLive';
import StorefrontBrand,{StorefrontHomeGrid} from './StorefrontBrand';
import StorefrontVisit from './StorefrontVisit';
import StorefrontEditor from './StorefrontEditor';
import {storefrontHref,storefrontLivePosition,type StorefrontSettings} from '@/lib/storefront';
import {sellerCatalogHref,sellerCatalogPage,sellerCatalogPageSize,sellerCatalogWindow} from '@/lib/seller-catalog-navigation';
import SellerDrawer from '@/components/SellerDrawer';
import PurchasedSneakerRotation from '@/components/PurchasedSneakerRotation';
import {Suspense} from 'react';

export type StorefrontSearch={listing?:string;page?:string;view?:string;from?:string;footwear?:string};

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
  const [seller,summary,user,room,layout,boutiqueRow]=await Promise.all([
    shopProfile(),
    client.rpc('seller_rating_summary',{p_seller:id}).single<{rating:number|null;review_count:number}>(),
    viewer(),
    !selected&&view!=='settings'?loadSellerLiveRoom(client,id).catch(()=>null):null,
    client.from('marketplace_profiles').select('store_live_position').eq('id',id).maybeSingle<{store_live_position:unknown}>(),
    client.from('marketplace_profiles').select('store_avatar_path,store_wallpaper_path,store_background_color,store_custom_accent,store_boutique_layout,store_social_links').eq('id',id).maybeSingle<BoutiqueSettings>(),
  ]);
  if(seller.error||summary.error) throw seller.error||summary.error;
  if(!seller.data) notFound();

  const boutiqueAvailable=!boutiqueRow.error&&Boolean(boutiqueRow.data);
  const shop={...seller.data,...boutiqueRow.data};
  const presentation=boutiqueLayout(shop.store_boutique_layout);
  const position=presentation==='live'?'top-banner':storefrontLivePosition(layout.data?.store_live_position);
  const publicHref=storefrontHref(shop.username);
  const currentHref=handleRoute?publicHref:'/sellers/'+id;
  const banner=shop.store_banner_path?client.storage.from('sneaker-photos').getPublicUrl(shop.store_banner_path).data.publicUrl:null;
  const assetUrl=(path:unknown)=>ownedStorefrontAsset(path,id)?client.storage.from('sneaker-photos').getPublicUrl(path).data.publicUrl:null;
  const avatar=assetUrl(shop.store_avatar_path);
  const wallpaper=assetUrl(shop.store_wallpaper_path);
  const themeStyle={
    '--shop-bg':boutiqueColor(shop.store_background_color)??'#0a0e16',
    '--shop-theme-accent':boutiqueColor(shop.store_custom_accent)??'#006bb6',
  } as CSSProperties;
  const themed=Boolean(wallpaper||shop.store_background_color||shop.store_custom_accent);
  const now=new Date().toISOString();
  const renderedAt=Date.parse(now);
  const ownsStore=user?.id===id;
  const profile=ownsStore&&(view==='settings'||!selected)&&seller.customizable
    ?await client.rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>()
    :null;
  const canEdit=Boolean(profile?.data?.seller_verified);
  const enhanced=buyerDashboardPreview();
  const favorite=enhanced&&user&&!ownsStore&&!selected?await client.from('buyer_seller_affinity')
    .select('favorite_since').eq('seller_id',id).maybeSingle<{favorite_since:string|null}>():null;
  if(view==='settings'&&ownsStore){
    let contactSettings:StorefrontContactSettings|null=null;
    if(canEdit&&user&&from!=='official'){
      // Owner-only draft. Neither this nor the Auth email is selected for public views.
      noStore();
      const service=admin();
      const [saved,provided]=await Promise.all([
        service.from('soldkicks_storefront_contacts').select('source,address,visible').eq('seller_id',user.id).maybeSingle<StorefrontContact>(),
        storefrontMailActive(process.env)?service.rpc('soldkicks_eligible_storefront_mail',{p_owner:user.id}):null,
      ]);
      if(!saved.error)contactSettings={
        contact:saved.data??null,
        registered:user.email_confirmed_at?storefrontContactAddress(user.email):null,
        provided:storefrontContactAddress(provided?.data),
      };
    }
    return <section data-browse-page="storefront" className="space-y-5">
      <div className="flex items-center gap-3">{(!enhanced||canEdit)&&<SellerDrawer sellerId={id} active={'/sellers/'+id+'?view=settings'}/>}<h1>Edit My Storefront</h1></div>
      {canEdit
        ?<StorefrontEditor sellerId={id} username={shop.username} bannerUrl={banner} settings={shop} livePosition={position} layoutAvailable={!layout.error} officialPreview={from==='official'} boutiqueAvailable={boutiqueAvailable} avatarUrl={avatar} wallpaperUrl={wallpaper}/>
        :<p className="panel">{!seller.customizable||profile?.error?'Storefront settings are temporarily unavailable.':<Link href="/profile?view=seller" className="underline">Complete seller verification to customize your storefront.</Link>}</p>}
      {contactSettings&&<StorefrontContactEditor {...contactSettings}/>}
      <Link href={from==='official'?'/marketplace?shop=official':publicHref} className="underline">View public storefront</Link>
    </section>;
  }
  let publicEmail:string|null=null;
  if(!selected&&view!=='settings'){
    noStore();
    const contact=await admin().rpc('soldkicks_public_storefront_contact',{
      p_seller:id,p_mail_active:storefrontMailActive(process.env),
    });
    if(!contact.error)publicEmail=storefrontContactAddress(contact.data);
  }
  const production=productionStorefrontEnabled();
  const footwear=production?footwearBrowseCategory(search.footwear):'all';
  const page=sellerCatalogPage(pageParam);
  const {start,end}=sellerCatalogWindow(page);
  const inventory=()=>client.from('sneaker_listings').select(listingFields)
    .eq('seller_id',id).eq('is_official',false).eq('status','active').in('listing_type',['buy_now','timed_auction'])
    .or('storefront_starts_at.is.null,storefront_starts_at.lte.'+now);
  const visible='listing_type.eq.buy_now,and(listing_type.eq.timed_auction,ends_at.gt.'+now+')';
  const privateLegacyWinner=user&&!ownsStore
    ?',and(listing_type.eq.timed_auction,storefront_duration_seconds.is.null,high_bidder_id.eq.'+user.id+')'
    :'';
  const validId=z.uuid().safeParse(selected);
  const browse=inventory().or(visible).order('created_at',{ascending:false}).order('id',{ascending:false});
  if(validId.success) browse.neq('id',validId.data);
  if(footwear==='kids')browse.eq('footwear_category','kids');
  else if(footwear!=='all')browse.in('footwear_category',[footwear,'unisex']);
  const featured=validId.success?await inventory().eq('id',validId.data).or(visible+privateLegacyWinner).maybeSingle():null;
  if(featured?.error)throw featured.error;
  const replacement=validId.success&&!featured?.data?await currentVariantListing(client,validId.data,id):null;
  const highlighted=(featured?.data??replacement??undefined) as unknown as StorefrontFeatured|undefined;
  const grouped=await groupedStorefrontPage(client,{sellerId:id,excluded:highlighted?.id??(validId.success?validId.data:null),offset:start,limit:end-start+1,footwear});
  const results=grouped??await browse.range(start,end);
  if(results.error)throw results.error;
  const items=results.data as unknown as StorefrontFeatured[];
  const others=items.slice(0,sellerCatalogPageSize).map(item=>({
    id:item.id,brand:item.brand,model_name:item.model_name,photo_urls:item.photo_urls,
    listing_type:item.listing_type,ends_at:item.ends_at,us_size:item.us_size,size_system:item.size_system,
    product_category:item.product_category,footwear_sizing:item.footwear_sizing,footwear_category:item.footwear_category,apparel_size:item.apparel_size,price_cents:item.price_cents,listing_group_id:item.listing_group_id,
    high_bid_cents:item.high_bid_cents,condition:item.condition,managed:item.storefront_duration_seconds!=null,
  }));
  const scopedHref=currentHref+(footwear==='all'?'':'?footwear='+footwear);
  const pageLink=(next:number)=>sellerCatalogHref(scopedHref,validId.success?validId.data:null,next,'catalog');
  const reviews=summary.data?.review_count??0;
  const catalog=<>{production&&!selected&&<ShopSizeCategoryFilter selected={footwear}
    href={category=>currentHref+(category==='all'?'':'?footwear='+category)+'#seller-catalog'}/>}<StorefrontCatalog items={others} featured={highlighted} selected={Boolean(selected)}
    banner={banner} ownsStore={ownsStore} currentHref={scopedHref} userId={user?.id??null} renderedAt={renderedAt}
    previousHref={page>1?pageLink(page-1):null} nextHref={items.length>sellerCatalogPageSize?pageLink(page+1):null}/></>;
  const featuredPair=others[0];
  const platformLabel='Powered by SoldKicks • Buyer Protection';
  return <div data-browse-page="storefront" data-storefront-boutique={presentation??'standard'}
    style={themed?themeStyle:undefined} className={'min-w-0 space-y-6 '+(themed?styles.boutiqueShell:'')}>
    {themed&&wallpaper&&<Image src={wallpaper} alt="" fill unoptimized sizes="100vw" className={styles.boutiqueWallpaper}/>}
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <Link href="/marketplace" className="inline-flex min-h-11 items-center text-sm underline">Back to SoldKicks Marketplace</Link>
      <Link href="/buyer-protection" className={styles.platformBadge}>{platformLabel}</Link>
    </div>
    {ownsStore&&(!enhanced||canEdit)&&<div className="flex flex-wrap items-center gap-3">
      <SellerDrawer sellerId={id} active="" hideStudio/>
      {!handleRoute&&<Link className="underline" href={publicHref}>Open public storefront link</Link>}
    </div>}
    {!ownsStore&&<StorefrontVisit sellerId={id} rememberForBuyer={Boolean(enhanced&&user&&!selected)}/>}
    {selected?<>
      <Link className="button min-h-11" href={publicHref}>Back to {shop.store_name||'@'+shop.username} storefront</Link>
      {catalog}
    </>:<>
      <StorefrontBrand shop={shop} username={shop.username} banner={banner} avatar={avatar}>
        <Link href={'/members/'+encodeURIComponent(shop.username)} className="inline-block text-sm underline">
          {reviews>0?`${summary.data?.rating} / 5 · ${reviews} ${reviews===1?'review':'reviews'}`:'No buyer reviews yet'}
        </Link>
        {publicEmail&&<a href={storefrontMailto(publicEmail)} className="inline-flex min-h-11 min-w-0 max-w-full items-center break-all text-sm underline" aria-label={'Email this storefront: '+publicEmail}>{publicEmail}</a>}
        {favorite&&!favorite.error&&<FavoriteSellerButton sellerId={id} initial={Boolean(favorite.data?.favorite_since)} storeName={shop.store_name||'@'+shop.username}/>}
        {canEdit&&<Link className="button min-h-11" href={currentHref+'?view=settings'}>Edit My Storefront</Link>}
      </StorefrontBrand>
      {presentation==='featured'&&featuredPair&&<Link
        href={sellerCatalogHref(scopedHref,featuredPair.id,1,'featured')}
        className={styles.featuredPair} aria-label={'View featured pair '+featuredPair.brand+' '+featuredPair.model_name}>
        {featuredPair.photo_urls[0]&&<Image src={featuredPair.photo_urls[0]} width={160} height={160}
          sizes="160px" unoptimized alt="" className={styles.featuredPhoto}/>}
        <span className="min-w-0 break-words"><span className="block text-xs font-bold uppercase tracking-wide text-orange-200">Featured grail</span>
          <strong className="text-xl">{featuredPair.brand} {featuredPair.model_name}</strong><br/><span className="underline">View listing</span></span>
      </Link>}
      {presentation==='live'&&!room&&<p className="panel muted">This shop isn’t live right now. Browse available pairs below.</p>}
      <StorefrontHomeGrid position={position} live={<StorefrontLive key={id} sellerId={id} initial={room} banner={position==='top-banner'}/>}>{catalog}</StorefrontHomeGrid>
      {handleRoute&&<Suspense fallback={null}><PurchasedSneakerRotation ownerId={id}/></Suspense>}
    </>}
    <footer className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-zinc-700/70 pt-3 text-sm">
      <Link href="/buyer-protection" className={styles.platformBadge}>{platformLabel}</Link>
      <Link href="/seller-guide" className="inline-flex min-h-11 items-center underline">About SoldKicks checkout and seller fees</Link>
    </footer>
  </div>;
}
