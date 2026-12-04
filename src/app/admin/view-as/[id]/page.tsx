import type {Metadata} from 'next';
import Image from 'next/image';
import Link from 'next/link';
import StorefrontBrand from '@/app/sellers/[id]/StorefrontBrand';
import {loadAdminUserPreview} from '@/lib/admin-user-preview';
import {exitUserPreviewHref,userPreviewDirectoryContext,userPreviewHref,userPreviewListingPage,userPreviewView,userPreviewViews} from '@/lib/admin-user-preview-policy';
import './view-as.css';

export const dynamic='force-dynamic';
export const metadata:Metadata={title:'Read-only user preview',robots:{index:false,follow:false}};

const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const date=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
const touch='button inline-flex min-h-11 items-center justify-center';
type Snapshot=Awaited<ReturnType<typeof loadAdminUserPreview>>;
type PreviewState=Snapshot['state'];

function DisabledAction({children}:{children:React.ReactNode}){
  return <button type="button" disabled className="min-h-11 opacity-60">{children}</button>;
}

function Buyer({state}:{state:PreviewState}){
  return <section className="space-y-3" aria-labelledby="buyer-preview-heading">
    <div className="panel space-y-2">
      <p className="muted text-sm">SoldKicks account</p>
      <h2 id="buyer-preview-heading">Buyer Dashboard</h2>
      <dl className="grid gap-2 sm:grid-cols-2">
        <div className="min-w-0"><dt className="muted text-sm">Account access</dt><dd>{state.accountRestricted?'Restricted on SoldKicks':'No account restriction recorded'}</dd></div>
        <div className="min-w-0"><dt className="muted text-sm">Payment setup</dt><dd>{state.cardOnFile?'Card setup recorded':'No card setup recorded'}</dd></div>
      </dl>
      <p className="muted text-sm">Card setup is a stored status, not a payment authorization. No card or billing details are shown.</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="panel space-y-2">
        <h3 className="font-semibold">My Purchases</h3>
        <p className="muted text-sm">A buyer can review orders, shipping and receipts here. Private order details are not included in this view.</p>
        <DisabledAction>Open order</DisabledAction>
      </div>
      <div className="panel space-y-2">
        <h3 className="font-semibold">Saved Items &amp; Bidding</h3>
        {state.tradeRestricted&&<p className="text-amber-200">Trading and bidding are restricted on this account.</p>}
        <p className="muted text-sm">Personal saved items, bids and account notices are not shown. This preview can’t save an item or place a bid.</p>
        <DisabledAction>Place bid</DisabledAction>
      </div>
    </div>
    <section className="panel space-y-2">
      <h3 className="font-semibold">Marketplace Checkout</h3>
      <p className="muted text-sm">{state.independentCheckoutReady?'Independent checkout is configured on the site.':'Independent seller checkout is in Preview.'}
        {' '}{state.officialCheckoutReady?'Eligible Official Drops can use live checkout outside this view.':'Live Official Drops checkout is not enabled here.'}</p>
      <DisabledAction>Buy now</DisabledAction>
    </section>
  </section>;
}

function Seller({state}:{state:PreviewState}){
  return <section className="space-y-3" aria-labelledby="seller-preview-heading">
    <div className="panel space-y-2">
      <p className="muted text-sm">SoldKicks account</p>
      <h2 id="seller-preview-heading">Seller Tools</h2>
      <p>{state.sellerVerified?'Seller verification recorded in SoldKicks.':'Seller verification has not been completed in SoldKicks.'}</p>
      {state.accountRestricted&&<p className="text-amber-200">Account access is restricted.</p>}
      {state.liveRestricted&&<p className="text-amber-200">Live hosting is suspended.</p>}
      <p className="muted text-sm">This is the saved seller status, not a live Stripe payout or balance check.</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="panel space-y-2">
        <h3 className="font-semibold">My Listings</h3>
        {state.tradeRestricted&&<p className="text-amber-200">Listing actions are restricted on this account.</p>}
        <p className="muted text-sm">Sellers manage inventory here. Open Public Storefront above to see this account’s published listings.</p>
        <DisabledAction>Post sneakers</DisabledAction>
      </div>
      <div className="panel space-y-2">
        <h3 className="font-semibold">Live Studio</h3>
        <p className="muted text-sm">{state.liveRestricted||state.accountRestricted?'Hosting is unavailable for this account.':state.sellerVerified?'Verified sellers can use Seller Studio when eligible.':'Seller verification is needed before hosting.'}</p>
        <DisabledAction>Go live</DisabledAction>
      </div>
    </div>
    <section className="panel space-y-2">
      <h3 className="font-semibold">Orders &amp; Payouts</h3>
      <p className="muted text-sm">No customer records, billing information or payout credentials are shown here.</p>
      <DisabledAction>{state.sellerVerified?'Manage payouts':'Continue seller setup'}</DisabledAction>
    </section>
  </section>;
}

function Storefront({snapshot,id,context,listingPage}:{
  snapshot:Snapshot;id:string;context:ReturnType<typeof userPreviewDirectoryContext>;listingPage:number;
}){
  return <section aria-labelledby="storefront-preview-heading" className="min-w-0 space-y-3">
    <h2 id="storefront-preview-heading">Public Storefront</h2>
    <p className="muted text-sm">A snapshot of what’s publicly listed. Buying, bidding and live video are disabled here.</p>
    {snapshot.shop&&<StorefrontBrand shop={snapshot.shop} username={snapshot.state.username} banner={snapshot.banner} preview/>}
    {!snapshot.items.length&&<p className="panel">No public listings on this page.</p>}
    <ul className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {snapshot.items.map(item=><li key={item.id} className="panel min-w-0 space-y-2 overflow-hidden">
        {item.image&&<Image src={item.image} alt="" width={360} height={240} unoptimized className="aspect-[3/2] h-auto w-full rounded object-contain"/>}
        <h3 className="break-words font-semibold">{item.title}</h3>
        <p>{item.timed?item.bidStarted?'High bid: ':'Starting bid: ':'Price: '}{money.format(item.price/100)}</p>
        {item.timed&&item.endsAt&&<p className="muted text-sm">Scheduled close: <time dateTime={item.endsAt}>{date.format(new Date(item.endsAt))} UTC</time></p>}
        <DisabledAction>{item.timed?'Place bid':'Buy now'}</DisabledAction>
      </li>)}
    </ul>
    {(listingPage>1||snapshot.moreItems)&&<nav aria-label="Storefront preview pagination" className="flex flex-wrap items-center gap-2">
      {listingPage>1&&<Link className={touch} prefetch={false} href={userPreviewHref(id,'storefront',context,listingPage-1)}>Previous listings</Link>}
      <p className="muted text-sm">Page {listingPage}</p>
      {snapshot.moreItems&&<Link className={touch} prefetch={false} href={userPreviewHref(id,'storefront',context,listingPage+1)}>Next listings</Link>}
    </nav>}
  </section>;
}

export default async function AdminUserPreview({params,searchParams}:{
  params:Promise<{id:string}>;searchParams:Promise<{view?:string;directoryRole?:string;directoryPage?:string;listingPage?:string}>;
}){
  const [{id},query]=await Promise.all([params,searchParams]);
  const view=userPreviewView(query.view);
  const context=userPreviewDirectoryContext(query.directoryRole,query.directoryPage);
  const listingPage=userPreviewListingPage(query.listingPage);
  const snapshot=await loadAdminUserPreview(id,view,listingPage);
  return <article data-admin-user-preview className="mx-auto min-w-0 max-w-5xl space-y-4 pb-7">
    <aside aria-label="Read-only user preview" className="admin-user-preview-banner rounded-b-lg border border-orange-400 bg-zinc-950 px-3 pb-2 shadow-xl">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="break-all text-xl font-bold text-orange-200">Viewing as @{snapshot.state.username}</h1>
          <p className="text-sm text-zinc-200">Read-only preview · you are still signed in as admin.</p>
        </div>
        <Link className={touch+' primary shrink-0'} href={exitUserPreviewHref(id,context)} prefetch={false}>Exit User View</Link>
      </div>
    </aside>
    <nav aria-label="User preview views" className="flex flex-wrap gap-2">
      {userPreviewViews.map(tab=><Link key={tab.value} className={touch+(tab.value===view?' border-orange-400 text-orange-200':'')}
        aria-current={tab.value===view?'page':undefined} prefetch={false} href={userPreviewHref(id,tab.value,context)}>{tab.label}</Link>)}
    </nav>
    {view==='seller'?<Seller state={snapshot.state}/>:view==='storefront'
      ?<Storefront snapshot={snapshot} id={id} context={context} listingPage={listingPage}/>
      :<Buyer state={snapshot.state}/>}
  </article>;
}
