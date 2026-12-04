import 'server-only';
import {notFound} from 'next/navigation';
import {requireAdministrator} from './administrator';
import {admin,db} from './server';
import {checkoutRoute} from './official-checkout-policy';
import {publicUserPreviewImage,userPreviewId,type UserPreviewView} from './admin-user-preview-policy';
import {storefrontAccents,type StorefrontAccent,type StorefrontSettings} from './storefront';

type ListingRow={
  id:string;brand:string;model_name:string;price_cents:number;high_bid_cents:number|null;
  listing_type:'buy_now'|'timed_auction';ends_at:string|null;photo_urls:string[]|null;
};
type PublicShop=StorefrontSettings&{username:string};
type EffectiveRestrictions={account?:{active?:boolean};live?:{active?:boolean};trade?:{active?:boolean}};
const listingLimit=12;

export async function loadAdminUserPreview(id:string,view:UserPreviewView,page:number){
  // Always check the actual request's verified admin before any target read.
  // Target ID is a filter only: no target cookies, sessions, tokens or writes.
  await requireAdministrator();
  const target=userPreviewId(id);
  if(!target)notFound();
  const client=admin();
  const [{data:profile,error},{data:moderation,error:moderationError}]=await Promise.all([
    client.from('marketplace_profiles').select('username,seller_verified,has_payment_method')
      .eq('id',target).maybeSingle<{username:string;seller_verified:boolean;has_payment_method:boolean}>(),
    client.rpc('marketplace_restriction_state',{p_user:target}),
  ]);
  if(error||moderationError)throw new Error('User preview unavailable');
  if(!profile)notFound();
  const restrictions=(moderation??{}) as EffectiveRestrictions;
  const state={
    username:profile.username,
    sellerVerified:profile.seller_verified===true,
    cardOnFile:profile.has_payment_method===true,
    accountRestricted:restrictions.account?.active===true,
    liveRestricted:restrictions.live?.active===true,
    tradeRestricted:restrictions.trade?.active===true,
    independentCheckoutReady:checkoutRoute(process.env,{is_official:false,listing_type:'buy_now'})==='configured',
    officialCheckoutReady:checkoutRoute(process.env,{is_official:true,listing_type:'buy_now'})==='official-live',
  };
  const empty={state,shop:null,banner:null,items:[],moreItems:false};
  if(view!=='storefront')return empty;
  const now=new Date().toISOString();
  // The signed-in admin's standard client still follows public RLS. Explicit
  // filters also exclude their own drafts if previewing their own profile.
  const publicClient=await db();
  const first=(page-1)*listingLimit;
  const [shop,inventory]=await Promise.all([
    publicClient.from('marketplace_profiles').select('username,bio,store_name,store_tagline,store_accent,store_banner_path')
      .eq('id',target).maybeSingle<PublicShop>(),
    publicClient.from('sneaker_listings').select('id,brand,model_name,price_cents,high_bid_cents,listing_type,ends_at,photo_urls')
      .eq('seller_id',target).eq('is_official',false).eq('status','active').is('moderated_at',null)
      .in('listing_type',['buy_now','timed_auction'])
      .or('storefront_starts_at.is.null,storefront_starts_at.lte.'+now)
      .or('listing_type.eq.buy_now,and(listing_type.eq.timed_auction,ends_at.gt.'+now+')')
      .order('created_at',{ascending:false}).order('id',{ascending:false}).range(first,first+listingLimit),
  ]);
  if(shop.error||inventory.error)throw new Error('Storefront snapshot unavailable');
  if(!shop.data)notFound();
  const input=shop.data;
  const accent=input.store_accent&&Object.hasOwn(storefrontAccents,input.store_accent)?input.store_accent as StorefrontAccent:'blue';
  const bannerUrl=input.store_banner_path?publicClient.storage.from('sneaker-photos')
    .getPublicUrl(input.store_banner_path).data.publicUrl:null;
  const listings=inventory.data as ListingRow[];
  return {
    state,shop: {
      username:input.username,bio:input.bio,store_name:input.store_name,
      store_tagline:input.store_tagline,store_accent:accent,store_banner_path:null,
    },
    banner:publicUserPreviewImage(bannerUrl,process.env.NEXT_PUBLIC_SUPABASE_URL),
    items:listings.slice(0,listingLimit).map(item=>({
      id:item.id,title:item.brand+' '+item.model_name,
      price:item.high_bid_cents??item.price_cents,timed:item.listing_type==='timed_auction',
      bidStarted:item.high_bid_cents!==null,endsAt:item.ends_at,
      image:publicUserPreviewImage(item.photo_urls?.[0],process.env.NEXT_PUBLIC_SUPABASE_URL),
    })),
    moreItems:listings.length>listingLimit,
  };
}
