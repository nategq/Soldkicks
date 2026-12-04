import {notFound} from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {z} from 'zod';
import {configured,db,viewer} from '@/lib/server';
import {dollars,listingFields,listingSize,type Listing} from '@/lib/market';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import FeaturedSneaker from './FeaturedSneaker';
import StorefrontLive from './StorefrontLive';
import StorefrontBrand from './StorefrontBrand';
import StorefrontVisit from './StorefrontVisit';
import StorefrontEditor from './StorefrontEditor';
import {storefrontHref,storefrontLivePosition,storefrontLogo,type StorefrontSettings} from '@/lib/storefront';
import {RemoveStorefrontListing} from './StorefrontSellerActions';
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
    .eq('seller_id',id).eq('is_official',false).eq('status','active').in('listing_type',['buy_now','timed_auction']);
  const visible='ends_at.is.null,ends_at.gt.'+now;
  const validId=z.uuid().safeParse(selected);
  const browse=inventory().or(visible).order('created_at',{ascending:false}).order('id',{ascending:false});
  if(validId.success) browse.neq('id',validId.data);
  const [results,featured]=await Promise.all([
    browse.range((page-1)*pageSize,page*pageSize),
    validId.success?inventory().eq('id',validId.data).or(visible+(user?',high_bidder_id.eq.'+user.id:'')).maybeSingle():null,
  ]);
  if(results.error||featured?.error) throw results.error||featured?.error;
  const items=results.data as unknown as Listing[];
  const highlighted=featured?.data as unknown as Listing|undefined;
  const others=items.slice(0,pageSize);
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
    {highlighted&&<section className="mx-auto max-w-2xl space-y-3" aria-label="Featured listing">
      <FeaturedSneaker item={highlighted} userId={user?.id??null}/>
      {ownsStore&&<RemoveStorefrontListing key={highlighted.id} id={highlighted.id} name={highlighted.brand+' '+highlighted.model_name} returnTo={currentHref}/>}
    </section>}
    {selected&&!highlighted&&<p role="status">This item is no longer available.</p>}
    <section className="relative isolate overflow-hidden rounded-xl border border-[#006BB6]/40 p-3 space-y-3 sm:p-5">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 flex items-center justify-center opacity-10"><Image src={banner??storefrontLogo} alt="" width={640} height={320} unoptimized className={banner?'size-full object-cover':'h-auto w-full max-w-xl object-contain'}/></div>
      <h2>{highlighted?'More From This Seller':'Items for Sale'}</h2>
      {others.length===0&&<p className="muted">No {highlighted?'other ':''}items for sale right now.</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {others.map(item=><li key={item.id}>
          <Link href={'?listing='+encodeURIComponent(item.id)} className="block space-y-1 rounded-xl bg-zinc-950/90 p-2 ring-1 ring-[#006BB6]/40">
            {item.photo_urls[0]&&<Image unoptimized width={320} height={320} src={item.photo_urls[0]}
              alt={item.brand+' '+item.model_name} className="aspect-square w-full rounded-xl object-contain"/>}
            <p className="font-semibold wrap-break-word">{item.brand} {item.model_name}</p>
            <p>{listingSize(item)}</p>
            <p className="font-bold text-[#F58426]">{dollars(item.high_bid_cents??item.price_cents)}</p>
          </Link>
          {ownsStore&&<RemoveStorefrontListing id={item.id} name={item.brand+' '+item.model_name}/>}
        </li>)}
      </ul>
      {(page>1||items.length>pageSize)&&<nav aria-label="Storefront pages" className="flex flex-wrap gap-3">
        {page>1&&<Link className="button" href={pageLink(page-1)}>Previous page</Link>}
        {items.length>pageSize&&<Link className="button" href={pageLink(page+1)}>Next page</Link>}
      </nav>}
    </section>
  </div>;
}
