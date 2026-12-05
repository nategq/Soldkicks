import {restrictionScopes,scopeLabels,type RestrictionState} from '@/lib/moderation-notice-policy';
import ModerationNotices from './ModerationNotices';
import {loadDropWatchAlerts} from '@/lib/dropwatch-alerts';
import Purchases from './Purchases';
import StorefrontPreviewInbox from './StorefrontPreviewInbox';
import SavedItems from './SavedItems';
import UsernameField from './UsernameField';
import BioForm from './BioForm';
import PostedSneakers from './PostedSneakers';
import DashboardDrawer from '@/components/DashboardDrawer';
import DashboardMailLink from '@/components/DashboardMailLink';
import {accountEmailLinks} from '@/lib/account-email-links';
import {loadInventory,loadSuppressedStorefrontStarts} from '@/lib/studio-inventory';
import {saveUsername} from './username';
import Link from 'next/link';
import {account,db,viewer,syncSeller} from '@/lib/server';
import {dollars} from '@/lib/market';
import {redirect} from 'next/navigation';
import {independentSellerOnboardingEnabled} from '@/lib/seller-country';
import ProfileActions,{OrderPayment} from './actions';
import BuyerDashboardSurface from './BuyerDashboardSurface';
import LocalizedFootwear from '@/components/LocalizedFootwear';
import type {LocalizedFootwearItem} from '@/lib/localized-footwear';

type ActiveBid = {
  amount_cents: number;
  listing: LocalizedFootwearItem & {id:string;model_name:string};
};

const views = [
  {key:'purchases',label:'My Purchases',href:'/profile?view=purchases'},
  {key:'saved',label:'Saved Items',href:'/profile?view=saved'},
  {key:'settings',label:'Profile & Settings',href:'/profile?view=settings'},
  {key:'seller',label:'Become a Seller',href:'/profile?view=seller'},
  {key:'notices',label:'Account Notices',href:'/profile?view=notices'},
] as const;

export default async function Profile({searchParams}:{searchParams:Promise<{view?:string;username?:string;bio?:string;delivery?:string;noticePage?:string}>}){
  const params=await searchParams;
  const user=await viewer();
  if(!user) redirect('/login');
  const [{data:role},{alerts},{data:moderation}]=await Promise.all([
    (await db()).rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>(),
    loadDropWatchAlerts(),
    (await db()).rpc('my_marketplace_restrictions'),
  ]);
  const restrictions=restrictionScopes.filter(scope=>(moderation as RestrictionState|null)?.[scope]?.active);
  const current=views.find(item=>item.key===params.view)??(params.username||params.bio?views[2]:views[0]);

  return <BuyerDashboardSurface>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p className="text-xs font-bold tracking-widest text-[#ffad69] uppercase">SoldKicks account</p>
        <h1 id="buyer-dashboard-title" className="mt-1">Buyer Dashboard</h1>
        <p className="muted mt-1 text-sm">Your purchases, saved sneakers, and account settings.</p>
      </div>
      <div className="ml-auto flex max-w-full flex-wrap items-center gap-2">
        <DashboardMailLink/>
        <DashboardDrawer items={[...views.map(({key,label,href})=>key==='seller'&&role?.seller_verified
          ?{label:'Seller Dashboard',href:'/sell'}:{label:key==='seller'&&!independentSellerOnboardingEnabled(process.env)?'Seller Onboarding (Coming Soon)':label,href}),{label:'My Drop Alerts'+(alerts.length?' ('+alerts.length+')':''),href:'/releases/alerts'},{label:'SoldKicks Mail',href:'/profile/mail'},{label:'Email Setup 📧',href:'/profile/mail/setup'},...accountEmailLinks(user.email)]} active={current.href} label="Buyer Dashboard"/>
      </div>
    </header>
    <nav aria-label="Buyer dashboard shortcuts" className="flex flex-wrap gap-2">
      {views.slice(0,3).map(item=><Link key={item.key} href={item.href}
        aria-current={current.key===item.key?'page':undefined}
        className={'button min-h-11 '+(current.key===item.key?'border-[#529ad0] bg-[#142c46]':'')}>
        {item.label}
      </Link>)}
    </nav>
    {restrictions.length>0&&<aside className="panel space-y-1 border-[#F58426] text-sm" aria-label="Active account restrictions">
      <p><strong>Active restrictions: </strong>{restrictions.map(scope=>scopeLabels[scope]).join(', ')}.</p>
      <Link href="/profile?view=notices" className="underline">Read your account notices</Link>
    </aside>}
    {current.key==='purchases'&&<BuyerPurchases userId={user.id} delivery={params.delivery}/>}
    {current.key==='saved'&&<SavedItems userId={user.id}/>}
    {current.key==='settings'&&<AccountSettings userId={user.id} result={params.username}/>}
    {current.key==='seller'&&<SellerTools userId={user.id}/>}
    {current.key==='notices'&&<ModerationNotices page={params.noticePage}/>}
  </BuyerDashboardSurface>;
}

async function BuyerPurchases({userId,delivery}:{userId:string;delivery?:string}){
  const client=await db();
  const now=new Date().toISOString();
  const [{data:orders,error},{data:wins,error:winError},{data:recentActiveBids,error:activeBidError}]=await Promise.all([
    client.from('orders').select('id,listing_id,seller_id,status,amount_cents,quantity,unit_price_cents,sneaker_title,sneaker_size,sneaker_size_system,sneaker_footwear_sizing,sneaker_footwear_category,sneaker_photo,listing_apparel_size,shipping_carrier,tracking_number,seller:marketplace_profiles!orders_seller_id_fkey(username),refund_cases(status)').eq('buyer_id',userId).order('created_at',{ascending:false}),
    client.from('sneaker_listings').select('id,brand,model_name,high_bid_cents,us_size,size_system,product_category,apparel_size,footwear_sizing,footwear_category').eq('high_bidder_id',userId)
      .eq('status','active').is('storefront_duration_seconds',null).lte('ends_at',now).order('ends_at',{ascending:false}),
    client.from('bids').select('amount_cents,listing:sneaker_listings!inner(id,brand,model_name,us_size,size_system,product_category,apparel_size,footwear_sizing,footwear_category)')
      .eq('bidder_id',userId).eq('listing.status','active')
      .or('ends_at.is.null,ends_at.gt.'+now,{referencedTable:'listing'})
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100).overrideTypes<ActiveBid[],{merge:false}>(),
  ]);
  const activeBids=new Map<string,ActiveBid>();
  for(const bid of recentActiveBids??[])if(!activeBids.has(bid.listing.id))activeBids.set(bid.listing.id,bid);
  const pendingIds=new Set(orders?.filter(order=>order.status==='pending').map(order=>order.listing_id));
  const unpaid=wins?.filter(item=>!pendingIds.has(item.id));
  return <>
    <StorefrontPreviewInbox/>
    {(activeBidError||activeBids.size>0)&&<div className="panel"><h2>Recent active bids</h2>
      {activeBidError&&<p role="alert">Active bids are temporarily unavailable.</p>}
      <ul>{Array.from(activeBids.values(),({listing,amount_cents})=><li key={listing.id} className="space-y-1 py-3">
        <p><Link className="underline" href={'/marketplace?listing='+encodeURIComponent(listing.id)}>{listing.model_name}</Link> · Your last bid: {dollars(amount_cents)}</p>
        <LocalizedFootwear item={listing}/>
      </li>)}</ul>
    </div>}
    {(winError||!!unpaid?.length)&&<div className="panel"><h2>Winning bids</h2>
      {winError&&<p role="alert">Winning bids are temporarily unavailable.</p>}
      <ul>{unpaid?.map(item=><li key={item.id} className="py-3">
        <p>{item.model_name} · {dollars(item.high_bid_cents)}</p><LocalizedFootwear item={item}/><OrderPayment listingId={item.id} label="Pay winning bid"/>
      </li>)}</ul>
    </div>}
    <Purchases orders={orders} unavailable={Boolean(error)} delivery={delivery}/>
  </>;
}

async function AccountSettings({userId,result}:{userId:string;result?:string}){
  const client=await db();
  const [{data:profile,error:profileError},personal,{data:reviewer}]=await Promise.all([
    client.rpc('my_marketplace_profile').single<{username:string;has_payment_method:boolean}>(),
    account(),
    client.from('refund_reviewers').select('user_id').eq('user_id',userId).maybeSingle(),
  ]);
  return <section className="panel space-y-3">
    <h2>Account Settings</h2>
    {profileError||!profile?<p role="alert">Your profile is temporarily unavailable.</p>:<>
      <p className="break-all font-semibold">@{profile.username}</p>
      <details open={Boolean(result)}><summary className="cursor-pointer underline">Change username</summary>
        <form action={saveUsername} className="mt-3 grid max-w-md gap-2">
          <UsernameField/>
          <button>Save username</button>
          {result&&<p role="status">{result==='saved'?'Username saved.':result==='taken'?'That username is already taken. Try another.':result==='invalid'?'Use 3–24 letters, numbers, or underscores.':'Could not save your username. Please try again.'}</p>}
        </form>
      </details>
      <BioForm initial={personal?.bio??''}/>
      <Link href={'/sellers/'+userId} className="inline-block underline">View public storefront</Link>
      <p>{process.env.STRIPE_MODE==='test'
        ?'SoldKicks Official Drops collect your card through live Stripe Checkout. Only use Stripe test cards for Preview bidding.'
        :profile.has_payment_method?'Card saved.':'Browsing and watching are free.'}</p>
    </>}
    <div><Link href="/profile/mail" className="button">SoldKicks Mail</Link></div>
    <ProfileActions mode="settings" buyerSandbox={process.env.STRIPE_MODE==='test'}/>
    {reviewer&&<Link href="/refund-review" className="button">Review refund requests</Link>}
  </section>;
}

async function SellerTools({userId}:{userId:string}){
  const onboardingOpen=independentSellerOnboardingEnabled(process.env);
  const [seller,client]=await Promise.all([onboardingOpen?syncSeller():account(),db()]);
  const [inventory,suppressed]=await Promise.all([loadInventory(client,userId),loadSuppressedStorefrontStarts(client)]);
  return <>
    {seller.seller_verified&&<section className="panel space-y-3">
      <h2>Seller Tools</h2>
      <p role="status">{onboardingOpen?'Seller Verified / Stripe Onboarded':'Your existing Seller Studio remains in Preview.'}</p>
      <div className="flex flex-wrap gap-2">
        <Link href="/sell" className="button">Seller Dashboard</Link>
        <Link href={'/sellers/'+userId} className="button">View public storefront</Link>
      </div>
      {onboardingOpen&&<ProfileActions mode="seller" verified/>}
    </section>}
    {!onboardingOpen&&<section className="panel space-y-2" aria-labelledby="seller-coming-soon">
      <h2 id="seller-coming-soon">Seller onboarding coming soon</h2>
      <p>Independent seller sign-up and checkout will open after Stripe Connect approval. SoldKicks Official Drops have separate direct checkout.</p>
      <p>Planned independent seller fee: 5.9% to SoldKicks, plus payment processing. Stripe’s standard US domestic online card rate is 2.9% + $0.30; actual processing may vary.</p>
      <Link href="/seller-guide" className="underline">Read the Seller Guide</Link>
    </section>}
    {onboardingOpen&&!seller.seller_verified&&<ProfileActions mode="seller"
      sellerSandbox={process.env.STRIPE_MODE==='test'} linkedSeller={Boolean(seller.stripe_account_id)}
      linkedCountry={seller.stripe_account_country} previewCountry={seller.stripe_preview_country}/>}
    {(seller.seller_verified||inventory.length>0)&&<PostedSneakers listings={inventory} suppressedIds={suppressed}/>}
  </>;
}
