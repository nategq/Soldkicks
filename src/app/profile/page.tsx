import {canShowOpenSellerSetup,openSellerSetupPath} from '@/lib/soldkicks-open-seller-onboarding-entry';
import SignedInAccountLabel from '@/components/SignedInAccountLabel';
import {accountIdentity} from '@/lib/signed-in-account';
import SignOut from '@/components/SignOut';
import {buyerReceiptOrderIds} from '@/lib/order-receipt-evidence';
import {sellerEntry} from '@/lib/seller-entry.mjs';
import {liveSellerPilotEntryPath} from '@/lib/soldkicks-live-seller-onboarding-pilot.mjs';
import type {User} from '@supabase/supabase-js';
import SellerSetupStatus from '@/components/SellerSetupStatus';
import {canShowPrivateSellerSetup} from '@/lib/seller-setup-entry';
import DashboardStudio from '@/components/DashboardStudio';
import VaultShortcut from '@/components/VaultShortcut';
import {loadDashboardStudio} from '@/lib/dashboard-studio-store';
import {communityEnabled} from '@/lib/community-environment';
import {listingVariantSandbox} from '@/lib/listing-variant-rollout';
import {buyerDashboardPreview} from '@/lib/buyer-dashboard-rollout';
import {loadBuyerFeedPreference} from '@/lib/buyer-feed';
import BuyerShops from './BuyerShops';
import BuyerFeedSettings from './BuyerFeedSettings';
import {footwearLibraryEnabled,footwearLibraryPath} from '@/lib/footwear-library-rollout';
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
import {paidOrderStatuses} from '@/lib/orders';
import {redirect} from 'next/navigation';
import {ordinarySettings} from '@/lib/ordinary-buy-now-runtime';
import {ordinarySellerPage} from '@/lib/ordinary-buy-now-onboarding';
import {independentSellerOnboardingEnabled} from '@/lib/seller-country';
import ProfileActions,{OrderPayment} from './actions';
import BuyerDashboardSurface from './BuyerDashboardSurface';

const views = [
  {key:'purchases',label:'My Purchases',href:'/profile?view=purchases'},
  {key:'saved',label:'Saved Items',href:'/profile?view=saved'},
  {key:'settings',label:'Profile & Settings',href:'/profile?view=settings'},
  {key:'favorites',label:'Favorite Sellers',href:'/profile?view=favorites'},
  {key:'seller',label:'Become a Seller',href:'/profile?view=seller'},
  {key:'notices',label:'Account Notices',href:'/profile?view=notices'},
] as const;

export default async function Profile({searchParams}:{searchParams:Promise<{view?:string;username?:string;bio?:string;delivery?:string;purchaseStatus?:string;noticePage?:string;page?:string}>}){
  const params=await searchParams;
  const user=await viewer();
  if(!user) redirect('/login');
  const enhanced=buyerDashboardPreview();
  if(enhanced&&params.view==='seller')return <section className="space-y-4" aria-label="Seller account">
    <Link href="/profile" className="button min-h-11">← Buyer Dashboard</Link>
    <h1>Seller Account</h1><SignedInAccountLabel account={accountIdentity(user)}/><SellerTools user={user} separate/>
  </section>;
  const [{data:role},{alerts},{data:moderation},privateSetup,openSetup]=await Promise.all([
    (await db()).rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>(),
    loadDropWatchAlerts(),
    (await db()).rpc('my_marketplace_restrictions'),
    canShowPrivateSellerSetup(user),
    canShowOpenSellerSetup(user,true),
  ]);
  const restrictions=restrictionScopes.filter(scope=>(moderation as RestrictionState|null)?.[scope]?.active);
  const accessibleViews=views.filter(item=>enhanced?item.key!=='seller':item.key!=='favorites');
  const requestedPage=Number(params.page);
  const page=Number.isSafeInteger(requestedPage)&&requestedPage>=1&&requestedPage<=10000?requestedPage:1;
  const current=accessibleViews.find(item=>item.key===params.view)??(params.username||params.bio?views[2]:views[0]);

  const dashboardItems=accessibleViews.map(({key,label,href})=>key==='seller'&&role?.seller_verified
    ?{label:'Seller Dashboard',href:'/sell'}:{label:key==='seller'?'Seller Setup':label,href});
  const studio=await loadDashboardStudio(await db(),user.id,'buyer');
  const sellEntry=sellerEntry(true,role?.seller_verified);
  return <BuyerDashboardSurface>
    <DashboardStudio initial={studio} heading={<header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 max-w-full">
        <p className="text-xs font-bold tracking-widest text-[#ffad69] uppercase">SoldKicks account</p>
        <h1 id="buyer-dashboard-title" className="mt-1">Buyer Dashboard</h1>
        <SignedInAccountLabel account={accountIdentity(user)}/>
        <p className="muted mt-1 text-sm">Your purchases, saved sneakers, and account settings.</p>
      </div>
      <div className="ml-auto flex max-w-full flex-wrap items-center gap-2">
        {privateSetup?<Link href={liveSellerPilotEntryPath} className="button primary inline-flex min-h-11 items-center font-bold">Complete Seller Setup</Link>:
        openSetup?<Link href={openSellerSetupPath} className="button primary inline-flex min-h-11 items-center font-bold">Become a Seller</Link>:
        <Link href={sellEntry.href} className="button primary inline-flex min-h-11 items-center font-bold">{sellEntry.label}</Link>}
        <DashboardMailLink/>
        {footwearLibraryEnabled()&&<Link href={footwearLibraryPath} className="button min-h-11">SoldKicks Footwear Library™</Link>}
        <DashboardDrawer items={[...dashboardItems,...(communityEnabled()?[{label:'Community™ Live Chat',href:'/community'}]:[]),{label:'SmartScan™ — Automatic Scan',href:'/scan'},{label:'Take or Upload a Photo',href:'/scan/photo'},{label:'My Drop Alerts'+(alerts.length?' ('+alerts.length+')':''),href:'/releases/alerts'},{label:'SoldKicks Mail',href:'/profile/mail'},{label:'Email Setup 📧',href:'/profile/mail/setup'},...accountEmailLinks(user.email)]} active={current.href} label="Buyer Dashboard"/>
      </div>
    </header>}>
    <nav aria-label="Buyer dashboard shortcuts" className="flex flex-wrap gap-2">
      {accessibleViews.filter(item=>item.key!=='seller').map(item=><Link key={item.key} href={item.href}
        aria-current={current.key===item.key?'page':undefined}
        className={'button min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 '+(current.key===item.key?'border-[#529ad0] bg-[#142c46]':'')}>
        {item.label}
      </Link>)}
    </nav>
    {restrictions.length>0&&<aside className="panel space-y-1 border-[#F58426] text-sm" aria-label="Active account restrictions">
      <p><strong>Active restrictions: </strong>{restrictions.map(scope=>scopeLabels[scope]).join(', ')}.</p>
      <Link href="/profile?view=notices" className="underline">Read your account notices</Link>
    </aside>}
    {current.key==='purchases'&&<VaultShortcut/>}
    {current.key==='purchases'&&<BuyerPurchases userId={user.id} delivery={params.delivery} purchaseStatus={params.purchaseStatus} enhanced={enhanced}/>}
    {enhanced&&current.key==='favorites'&&<BuyerShops favorites page={page}/>}
    {current.key==='saved'&&<SavedItems key={user.id} userId={user.id}/>}
    {current.key==='settings'&&<AccountSettings user={user} result={params.username} enhanced={enhanced}/>}
    {!enhanced&&current.key==='seller'&&<LegacySellerAccount user={user}/>}
    {current.key==='notices'&&<ModerationNotices page={params.noticePage}/>}
    </DashboardStudio>
  </BuyerDashboardSurface>;
}

async function LegacySellerAccount({user}:{user:User}){
  return <SellerTools user={user}/>;
}

type CurrentBid={amount_cents:number;listing:{id:string;model_name:string}};
async function BuyerPurchases({userId,delivery,purchaseStatus,enhanced}:{userId:string;delivery?:string;purchaseStatus?:string;enhanced:boolean}){
  const client=await db();
  const now=new Date().toISOString();
  const [{data:orders,error},{data:wins,error:winError},bidResult,spendResult]=await Promise.all([
    client.from('orders').select('id,listing_id,seller_id,status,amount_cents,sneaker_title,sneaker_size,sneaker_size_system,sneaker_footwear_sizing,sneaker_photo,listing_apparel_size,shipping_carrier,tracking_number,seller:marketplace_profiles!orders_seller_id_fkey(username),refund_cases(status)'+(listingVariantSandbox()?',quantity,unit_price_cents,official_variant_sandbox':'')).eq('buyer_id',userId).order('created_at',{ascending:false}),
    client.from('sneaker_listings').select('id,model_name,high_bid_cents').eq('high_bidder_id',userId)
      .eq('status','active').is('storefront_duration_seconds',null).lte('ends_at',now).order('ends_at',{ascending:false}),
    enhanced?client.from('bids').select('amount_cents,listing:sneaker_listings!inner(id,model_name)').eq('bidder_id',userId)
      .eq('listing.status','active').or('ends_at.is.null,ends_at.gt.'+now,{referencedTable:'listing'})
      .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100).overrideTypes<CurrentBid[],{merge:false}>():null,
    enhanced?client.rpc('my_buyer_total_spent',{p_live:process.env.VERCEL_ENV==='production'}):null,
  ]);
  const activeBids=new Map<string,CurrentBid>();
  for(const bid of bidResult?.data??[])if(!activeBids.has(bid.listing.id))activeBids.set(bid.listing.id,bid);
  const spent=spendResult?.data==null?Number.NaN:Number(spendResult.data);
  const purchases=orders as unknown as Parameters<typeof Purchases>[0]['orders'];
  const receiptOrderIds=await buyerReceiptOrderIds(userId,(purchases??[]).filter(order=>!order.official_variant_sandbox&&paidOrderStatuses.includes(order.status)).map(order=>order.id));
  const pendingIds=new Set(purchases?.filter(order=>order.status==='pending').map(order=>order.listing_id));
  const unpaid=wins?.filter(item=>!pendingIds.has(item.id));
  return <>
    {enhanced&&<>
      <section aria-label="Buyer activity summary" className="grid gap-3 sm:grid-cols-2">
        <div className="panel border-[#006BB6]/35"><h2 className="text-base">Total spent</h2>
          <p className="font-black tabular-nums">{spendResult?.error||!Number.isSafeInteger(spent)?'Temporarily unavailable':dollars(spent)}</p>
          <p className="muted text-xs">{process.env.VERCEL_ENV==='production'?'Recorded live purchases, less recorded refunds.':'Recorded Sandbox payments, less recorded refunds.'}</p>
        </div>
        <div className="panel border-[#006BB6]/35"><h2 className="text-base">Recent active bids</h2>
          <p className="font-black tabular-nums">{bidResult?.error?'Temporarily unavailable':activeBids.size}</p>
          {activeBids.size>0&&<ul className="mt-2 space-y-1 text-sm">{[...activeBids.values()].map(bid=><li key={bid.listing.id}>
            <Link className="underline" href={'/marketplace?listing='+bid.listing.id}>{bid.listing.model_name}</Link> · {dollars(bid.amount_cents)}
          </li>)}</ul>}
        </div>
      </section>
      <BuyerShops/>
    </>}
    {process.env.VERCEL_ENV!=='production'&&<StorefrontPreviewInbox/>}
    {(winError||!!unpaid?.length)&&<div className="panel"><h2>Winning bids</h2>
      {winError&&<p role="alert">Winning bids are temporarily unavailable.</p>}
      <ul>{unpaid?.map(item=><li key={item.id} className="py-3">
        {item.model_name} · {dollars(item.high_bid_cents)}<OrderPayment listingId={item.id} label="Pay winning bid"/>
      </li>)}</ul>
    </div>}
    <Purchases orders={purchases} unavailable={Boolean(error)} delivery={delivery} purchaseStatus={purchaseStatus} receiptOrderIds={receiptOrderIds}/>
  </>;
}

async function AccountSettings({user,result,enhanced}:{user:User;result?:string;enhanced:boolean}){
  const userId=user.id;
  const client=await db();
  const [{data:profile,error:profileError},personal,reviewer,feed]=await Promise.all([
    client.rpc('my_marketplace_profile').single<{username:string;has_payment_method:boolean}>(),
    enhanced?null:account(),
    enhanced?null:client.from('refund_reviewers').select('user_id').eq('user_id',userId).maybeSingle(),
    enhanced?loadBuyerFeedPreference(client):null,
  ]);
  return <>{feed&&<BuyerFeedSettings initial={feed.preference} unavailable={feed.unavailable}/>}<section className="panel space-y-3">
    <h2>Account Settings</h2>
    <SignedInAccountLabel account={accountIdentity(user)}/>
    <SignOut switchAccount/>
    {profileError||!profile?<p role="alert">Your profile is temporarily unavailable.</p>:<>
      <p className="break-all font-semibold">@{profile.username}</p>
      <details open={Boolean(result)}><summary className="cursor-pointer underline">Change username</summary>
        <form action={saveUsername} className="mt-3 grid max-w-md gap-2">
          <UsernameField/>
          <button>Save username</button>
          {result&&<p role="status">{result==='saved'?'Username saved.':result==='taken'?'That username is already taken. Try another.':result==='invalid'?'Use 3–24 letters, numbers, or underscores.':'Could not save your username. Please try again.'}</p>}
        </form>
      </details>
      {!enhanced&&<>
        <BioForm initial={personal?.bio??''}/>
        <Link href={'/sellers/'+userId} className="inline-block underline">View public storefront</Link>
      </>}
      <p>{enhanced&&process.env.VERCEL_ENV==='preview'
        ?'This Preview uses the isolated SoldKicks Sandbox. Use test details only.'
        :process.env.STRIPE_MODE==='test'
        ?'SoldKicks Official Drops collect your card through live Stripe Checkout. Seller onboarding and payouts are not open yet.'
        :profile.has_payment_method?'Card saved.':'Browsing and watching are free.'}</p>
    </>}
    <div><Link href="/profile/mail" className="button">SoldKicks Mail</Link></div>
    <ProfileActions mode="settings" buyerSandbox={process.env.STRIPE_MODE==='test'} cardSetupAvailable={!enhanced||process.env.VERCEL_ENV!=='production'}/>
    {!enhanced&&reviewer?.data&&<Link href="/refund-review" className="button">Review refund requests</Link>}
  </section></>;
}

async function SellerTools({user,separate=false}:{user:User;separate?:boolean}){
  const userId=user.id;
  const onboardingOpen=independentSellerOnboardingEnabled(process.env);
  const buyNow=ordinarySettings();
  const [seller,client,privateSetup,openSetup]=await Promise.all([onboardingOpen?syncSeller():account(),db(),
    onboardingOpen?false:canShowPrivateSellerSetup(user),canShowOpenSellerSetup(user,true)]);
  const [inventory,suppressed]=await Promise.all([loadInventory(client,userId),loadSuppressedStorefrontStarts(client)]);
  return <>
    {buyNow?.livemode&&<section className="panel space-y-2">
      <h2>Sell sneakers with Buy Now</h2>
      <p className="muted text-sm">Complete U.S. seller verification securely through Stripe Express.</p>
      {buyNow.onboardingOnly&&<p className="muted text-sm">Seller setup is open. Listings and buyer checkout are not open yet.</p>}
      <Link href={ordinarySellerPage} className="button primary inline-flex min-h-11 items-center">Set up Buy Now selling</Link>
    </section>}
    {openSetup&&!privateSetup&&<section className="panel space-y-2">
      <h2>Set up auction selling</h2>
      <Link href={openSellerSetupPath} className="button primary inline-flex min-h-11 items-center">Become a Seller</Link>
    </section>}
    {!onboardingOpen&&(!openSetup||privateSetup)&&<SellerSetupStatus privateSetup={privateSetup} existingSeller={seller.seller_verified&&!privateSetup} overview/>}
    {seller.seller_verified&&<section className="panel space-y-3">
      <h2>Seller Tools</h2>
      <p role="status">{onboardingOpen?'Seller Verified / Stripe Onboarded':'Your existing Seller Studio and listings remain available.'}</p>
      <div className="flex flex-wrap gap-2">
        <Link href="/sell" className="button">Seller Dashboard</Link>
        <Link href={'/sellers/'+userId} className="button">View public storefront</Link>
      </div>
      {separate&&<BioForm initial={seller.bio??''}/>}
      {onboardingOpen&&<ProfileActions mode="seller" verified/>}
    </section>}
    {!onboardingOpen&&<p className="muted text-sm">Independent marketplace fee: 7% when enabled. Payment processing is separate. <Link href="/seller-guide" className="underline">Read the Seller Guide</Link></p>}
    {onboardingOpen&&!openSetup&&!seller.seller_verified&&<ProfileActions mode="seller"
      sellerSandbox={process.env.STRIPE_MODE==='test'} linkedSeller={Boolean(seller.stripe_account_id)}
      linkedCountry={seller.stripe_account_country} previewCountry={seller.stripe_preview_country}/>}
    {(seller.seller_verified||inventory.length>0)&&<PostedSneakers listings={inventory} suppressedIds={suppressed}/>}
  </>;
}
