import SignedInAccountLabel from '@/components/SignedInAccountLabel';
import {accountIdentity} from '@/lib/signed-in-account';
import {hasSoldKicksAdminAccess} from '../../lib/soldkicks-admin-access.mjs';
import {communityEnabled} from '@/lib/community-environment';
import {footwearLibraryEnabled,footwearLibraryPath} from '@/lib/footwear-library-rollout';
import HomeLink from '@/components/HomeLink';
import AdminListingFeed from './AdminListingFeed';
import AdminActiveLiveRooms from './AdminActiveLiveRooms';
import AdminUsersEarningsDirectory,{type AdminDirectoryParams} from './AdminUsersEarningsDirectory';
import AdminTimedRestrictions from './AdminTimedRestrictions';
import type {RestrictionState} from '@/lib/moderation-notice-policy';
import AdminRemoveListing from '@/components/AdminListingModeration';
import {orderStripeMode} from '@/lib/official-checkout-policy';
import LegacyAdminAnchor from './LegacyAdminAnchor';
import {fulfillmentCounts,fulfillmentLabels,fulfillmentView,fulfillmentViews,matchesFulfillmentView} from './admin-fulfillment-queue';
import DropWatchPhotoApprovals from './DropWatchPhotoApprovals';
import DropWatchAdminSync from './DropWatchAdminSync';
import OrderAddress,{hasShippingAddress} from '@/components/OrderAddress';
import DropshipFulfillmentForm,{SupplierOrderSummary} from '@/components/DropshipFulfillmentForm';
import {loadSupplierOrders} from '@/lib/supplier-orders';
import SignOut from '@/components/SignOut';
import {changeTopSeller} from './top-seller';
import AccountSupportPanel,{type AccountSupportEvent} from './AccountSupportPanel';
import {routedSupportInbox} from '@/lib/support-mailbox';
import Terminal from './Terminal';
import ModerationHistory from './ModerationHistory';
import {admin,viewer,stripeForMode} from '@/lib/server';
import {redirect} from 'next/navigation';
import Link from 'next/link';
export const dynamic='force-dynamic';
type Point={label:string;value:number;visitors?:number};
function Bars({title,points}:{title:string;points:Point[]}){const max=Math.max(1,...points.map(p=>p.value));return <section className="panel"><h2>{title}</h2>{!points.length&&<p>No observations yet.</p>}{points.map(p=><div key={p.label} className="my-2"><div className="flex justify-between"><span>{p.label}</span><span>{p.value}{p.visitors!==undefined?' / '+p.visitors+' sessions':''}</span></div><div style={{height:8,background:'#334155',borderRadius:4}}><div style={{height:8,width:(100*p.value/max)+'%',background:'#38bdf8',borderRadius:4}}/></div></div>)}</section>}
const money=(n:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
const tabs = [
 ['overview','Overview'],
 ['approvals','DropWatch Approvals'],
 ['releases','Releases & Sync'],
 ['marketplace','Marketplace & Orders'],
 ['users','Users & Settings'],
 ['moderation','Moderation'],
 ['support','Customer Support'],
] as const;
type Tab = (typeof tabs)[number][0];
type Params = AdminDirectoryParams & {tab?:string;q?:string;status?:string;photo_approvals?:string;photo_count?:string;sync_result?:string;sync?:string;shipping?:string;designation?:string;fulfillment?:string;supportFilter?:string;auditTarget?:string;auditId?:string};

async function Overview() {
 const metrics=await admin().rpc('admin_metrics');
 if(metrics.error)throw new Error('Admin metrics unavailable');
 const m=metrics.data;
 const cards=[['Registered users',m.users],['Non-verified users',Math.max(0,m.users-m.sellers)],['Verified sellers',m.sellers],['New today (UTC)',m.today],['New 7 days',m.week],['New 30 days',m.month],['Paid orders',m.paid],['Live gross paid volume',money(m.gross)],['Recorded live platform fees',money(m.fees)],['Pending orders',m.pending],['Failed / expired',m.failed],['Page views',m.views],['Unique sessions',m.sessions],['Average observed session (sec)',Math.round(m.duration)]];
 return <div id="overview" className="space-y-3">
   <div className="grid gap-2 sm:grid-cols-3">{[['Live sessions & page views',m.views,[11,12,13]],['Users & verified sellers',m.users,[0,1,2,3,4,5]],['Orders & live gross volume',money(m.gross),[6,7,8,9,10]]].map(([label,value,indices])=><details className="panel" key={String(label)}><summary>{String(label)} · {String(value)}</summary>{(indices as number[]).map(i=><p key={i}>{cards[i][0]}: {cards[i][1]}</p>)}</details>)}</div>
   <Terminal/>
   {process.env.SOLDKICKS_DIRECT_AUCTION_OPERATOR_REVIEW==='enabled'&&<Link href="/admin/auction-capture-review" className="button">Auction Payment Review</Link>}
   <details className="panel"><summary>Traffic sources & session duration</summary><p>Average observed session: {Math.round(m.duration)} seconds</p><Bars title="Daily traffic — last 30 days" points={m.trend}/><Bars title="Traffic sources" points={m.sources}/><Bars title="Top pages" points={m.pages}/></details>
   <p className="text-sm text-zinc-400">Recorded fees are not net earnings. Unique sessions are not unique people.</p>
 </div>;
}

async function CustomerSupport({filter}:{filter?:string}) {
 const {data,error}=await admin().rpc('soldkicks_account_support_feed').select('id,kind,username,occurred_at,attempts');
 return <AccountSupportPanel events={(data??[]) as AccountSupportEvent[]} eventsAvailable={!error&&Array.isArray(data)}
   inboxHref={routedSupportInbox} filter={filter}/>;
}

async function UsersSettings({designation}:{designation?:string}) {
 const profiles=await admin().from('marketplace_profiles').select('id,username,seller_verified,is_top_seller').limit(10000);
 if(profiles.error)throw new Error('Admin users unavailable');
 return <div className="space-y-3">
   <Link href="/admin?tab=support#account-support" className="button inline-flex min-h-11 items-center">Customer Support &amp; access alerts</Link>
   <details id="top-seller-settings" className="panel" open={designation?true:undefined}>
     <summary>Top Seller designations</summary>
     <p className="muted my-2 text-sm">A Top Seller’s open storefront timed bid can use their existing homepage slot. Status is assigned or removed here, not by sales volume.</p>
     {designation&&<p className="my-2 text-sm" role="status">{designation==='saved'?'Top Seller status saved.':'Could not save Top Seller status. Only verified sellers can be added.'}</p>}
     <div className="overflow-x-auto"><table className="w-full text-left">
       <thead><tr><th>Username</th><th>Seller verified</th><th>Top Seller</th></tr></thead>
       <tbody>{profiles.data.map(p=><tr key={p.id}><td>{p.username}</td><td>{p.seller_verified?'Yes':'No'}</td>
         <td>{(p.seller_verified||p.is_top_seller)?<form action={changeTopSeller} className="py-1">
           <input type="hidden" name="seller_id" value={p.id}/>
           <button type="submit" name="designation" value={p.is_top_seller?'no':'yes'}
             aria-label={(p.is_top_seller?'Remove Top Seller status from @':'Mark as Top Seller: @')+p.username}>
             {p.is_top_seller?'Remove status':'Mark Top Seller'}
           </button>
         </form>:<span className="muted">Not eligible</span>}</td>
       </tr>)}</tbody>
     </table></div>
   </details>
   <div className="panel flex flex-wrap items-center gap-3"><Link href="/profile">My Profile &amp; Payouts</Link><SignOut switchAccount/><SignOut/></div>
 </div>;
}

async function MarketplaceOrders({params,adminId}:{params:Params;adminId:string}) {
 const client=admin();
 const [metrics,orders,profiles,items]=await Promise.all([
   client.rpc('admin_metrics'),
   client.from('orders').select('id,buyer_id,seller_id,listing_id,amount_cents,status,stripe_session_id,payment_livemode,created_at,shipping,is_dropship').order('created_at',{ascending:false}).limit(100),
   client.from('marketplace_profiles').select('id,username').limit(10000),
   client.from('sneaker_listings').select('id,model_name').limit(10000),
 ]);
 if(orders.error||!orders.data)return <section className="panel" aria-labelledby="fulfillment-queue-heading">
   <h2 id="fulfillment-queue-heading">Live fulfillment queue</h2>
   <p role="alert">Orders are temporarily unavailable. Refresh before making any fulfillment decisions.</p>
 </section>;
 const fulfillmentRows=orders.data.map(order=>({...order,hasShippingAddress:hasShippingAddress(order.shipping)}));
 const queue=fulfillmentCounts(fulfillmentRows);
 const selectedFulfillment=fulfillmentView(params.fulfillment);
 const queuePanel=<section className="panel space-y-3" aria-labelledby="fulfillment-queue-heading">
   <h2 id="fulfillment-queue-heading">Live fulfillment queue</h2>
   <p className="muted text-sm">Based on the latest 100 orders in this workspace. Counts exclude test orders and the separate ordinary Buy Now ledger.</p>
   <nav aria-label="Live fulfillment filters" className="grid gap-2 sm:grid-cols-3">
     {fulfillmentViews.map(view=><Link key={view} href={`/admin?tab=marketplace&fulfillment=${view}#transactions`} prefetch={false}
       aria-current={view===selectedFulfillment?'page':undefined}
       className="button flex min-h-11 items-center justify-between gap-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400">
       <span>{fulfillmentLabels[view]}</span><strong>{queue[view]}</strong>
     </Link>)}
   </nav>
   {queue.waiting===0&&<p className="text-sm" role="status">No live orders awaiting shipment in this set.</p>}
   {selectedFulfillment&&<Link href="/admin?tab=marketplace#transactions" className="inline-flex min-h-11 items-center underline">Clear fulfillment filter</Link>}
 </section>;
 if(metrics.error||profiles.error||items.error||!metrics.data||!profiles.data||!items.data)return <div className="space-y-3">
   {queuePanel}
   <p role="alert" className="panel">Transaction details are temporarily unavailable. Refresh to review individual orders.</p>
 </div>;
 const m=metrics.data;
 const names=new Map(profiles.data.map(p=>[p.id,p.username]));
 const products=new Map(items.data.map(p=>[p.id,p.model_name]));
 const shippingFeedback=params.shipping==='saved'?'Supplier shipping was saved.':params.shipping==='invalid'?'Check the supplier order ID, carrier, and tracking number.':params.shipping==='unavailable'?'The order could not be marked as shipped. Refresh and try again.':null;
 const query=params.q?.toLowerCase();
 const rows=fulfillmentRows.filter(o=>(!selectedFulfillment||matchesFulfillmentView(o,selectedFulfillment))&&(!params.status||o.status===params.status)&&(!query||[o.id,names.get(o.buyer_id),names.get(o.seller_id),products.get(o.listing_id)].join(' ').toLowerCase().includes(query)));
 const supplierRecords=await loadSupplierOrders(adminId,true,rows.filter(o=>o.is_dropship).map(o=>o.id));
 const stripeStatuses=await Promise.all(rows.slice(0,25).map(async o=>{try{return o.stripe_session_id?(await stripeForMode(orderStripeMode(o)).checkout.sessions.retrieve(o.stripe_session_id)).payment_status:'Not created'}catch{return 'Unavailable'}}));
 return <div className="space-y-3">
   <div className="panel flex flex-wrap gap-4"><Link href="/marketplace">View Marketplace</Link><Link href="/admin/official-drops">Official Drops Management</Link><Link href="/admin/dropship-suppliers">Dropship Suppliers</Link><Link href="/admin/catalog">SmartScan™ Catalog Management</Link>{footwearLibraryEnabled()&&<><Link href={footwearLibraryPath}>Footwear Library™</Link><Link href="/admin/catalog#footwear-library-admin">Manage Footwear Library™</Link></>}</div>
   {shippingFeedback&&<p role="status">{shippingFeedback}</p>}
   {queuePanel}
   <details id="transactions" className="panel" open><summary>Transactions & fee log</summary><p>Recorded live platform fees: {money(m.fees)}</p><p>Test gross volume: {money(m.test_gross??0)} · test platform fees: {money(m.test_fees??0)}</p><section className="panel"><h2>{selectedFulfillment?fulfillmentLabels[selectedFulfillment]:'Recent transactions'}</h2><form action="/admin#transactions" className="flex flex-wrap gap-2"><input type="hidden" name="tab" value="marketplace"/>{selectedFulfillment&&<input type="hidden" name="fulfillment" value={selectedFulfillment}/>}<input name="q" defaultValue={params.q} placeholder="Search buyer, seller, item or order"/><select name="status" defaultValue={params.status||''}><option value="">All statuses</option>{['awaiting_shipment','shipped','delivered','paid','pending','failed','expired','cancelled'].map(s=><option key={s}>{s}</option>)}</select><button>Filter</button></form><p>Latest 100 orders; Stripe payment status checked for first 25 matching orders.</p>{rows.length===0&&<p role="status" className="muted text-sm">No transactions match the current filters.</p>}<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{['Buyer','Seller','Item','Amount','Order','Stripe','Shipping'].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{rows.map((o,i)=><tr key={o.id}><td>{names.get(o.buyer_id)||'Unknown'}</td><td>{names.get(o.seller_id)||'Unknown'}</td><td>{products.get(o.listing_id)||'Unknown'}</td><td>{money(o.amount_cents)}</td><td>{o.status}{o.is_dropship&&<span className="ml-2 rounded border border-orange-400/60 px-2 py-1 text-sm">Dropship order</span>}</td><td>{stripeStatuses[i]||'Not checked'}</td><td><SupplierOrderSummary supplier={supplierRecords.get(o.id)}/>{o.shipping&&<details><summary>View address</summary><OrderAddress shipping={o.shipping}/></details>}{o.is_dropship&&['paid','awaiting_shipment'].includes(o.status)&&hasShippingAddress(o.shipping)&&
    <DropshipFulfillmentForm orderId={o.id} source="admin"/>}</td></tr>)}</tbody></table></div></section></details>
 </div>;
}

export default async function Admin({searchParams}:{searchParams:Promise<Params>}) {
 const user=await viewer();if(!user)redirect('/login');
 if(!hasSoldKicksAdminAccess(user))redirect('/profile');
 const params=await searchParams;
 const fallback:Tab=params.photo_approvals||params.photo_count?'approvals':params.sync_result||params.sync?'releases':params.q||params.status||fulfillmentView(params.fulfillment)?'marketplace':'overview';
 const selected=tabs.find(([id])=>id===params.tab)?.[0]??fallback;
 return <main className="mx-auto max-w-6xl space-y-4">
   <LegacyAdminAnchor/>
   <header className="sticky top-0 z-30 bg-zinc-950 p-3 rounded-xl flex items-center justify-between gap-2"><a href="#admin-workspace" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:rounded-lg focus:bg-[#F58426] focus:px-3 focus:py-2 focus:font-semibold focus:text-zinc-950">Skip to admin workspace</a><HomeLink>← Back to Site</HomeLink><h1 className="m-0 text-base font-bold">Admin</h1><details className="relative"><summary aria-label="Open navigation" className="cursor-pointer list-none [&::-webkit-details-marker]:hidden" style={{listStyle:'none',fontSize:26}}>☰</summary><nav className="absolute right-0 top-full w-64 max-w-[80vw] max-h-[65vh] overflow-auto bg-zinc-900 border border-zinc-700 rounded-xl p-4 grid gap-3">{[['/admin?tab=approvals#dropwatch-photo-approvals','DropWatch Photo Approvals'],['/admin?tab=overview','Overview & trading chart'],['/marketplace','Marketplace'],['/auctions','Auctions'],['/releases','Upcoming releases'],['/sell/post','+ Post Sneakers'],['/sell/studio','Go Live / Seller Studio'],['/live-rooms','Live Rooms'],['/profile','My Profile & Payouts'],['/faq','FAQ'],['/admin?tab=support#account-support','Support inbox & access alerts'],['/admin?tab=users#users','Users & earnings'],['/admin?tab=moderation','Moderation'],['/admin?tab=marketplace#transactions','Orders & revenue'],['/admin/official-drops','Official Drops'],['/admin/dropship-suppliers','Dropship Suppliers'],['/admin/dropwatch','DropWatch™ Management'],['/','Public homepage']].map(([href,label])=>href==='/'?<HomeLink key={href}>{label}</HomeLink>:<Link key={href} href={href}>{label}</Link>)}<SignOut switchAccount/><SignOut/></nav></details></header>
   <SignedInAccountLabel account={accountIdentity(user)}/>
   <p className="text-sm text-zinc-400">Private dashboard · Stripe {process.env.STRIPE_MODE==='live'?'live':'test'}</p>
   <nav aria-label="Admin dashboard sections" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
     {tabs.map(([id,label])=><Link key={id} href={id==='approvals'?'/admin?tab=approvals#dropwatch-photo-approvals':`/admin?tab=${id}`} prefetch={false} aria-current={selected===id?'page':undefined} className={`flex min-h-11 min-w-0 items-center rounded-lg border px-3 py-2 text-sm wrap-break-word focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 ${selected===id?'border-orange-400 bg-orange-400/10 font-semibold text-orange-200':'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500'}`}>{label}</Link>)}
   </nav>
   <section id="admin-workspace" tabIndex={-1} aria-labelledby="admin-workspace-title" className="scroll-mt-24 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-orange-400">
    <h2 id="admin-workspace-title" className="sr-only">{tabs.find(([id])=>id===selected)?.[1]}</h2>
   {selected==='overview'&&<Overview/>}
   {selected==='approvals'&&<div className="space-y-3">
     <DropWatchPhotoApprovals result={params.photo_approvals} count={params.photo_count}/>
     <DropWatchAdminSync returnTab="approvals" result={params.sync_result??params.sync}/>
   </div>}
   {selected==='releases'&&<div className="space-y-3">
     <DropWatchAdminSync result={params.sync_result??params.sync}/>
     <div className="panel flex flex-wrap gap-4"><Link href="/admin/dropwatch">DropWatch™ Management</Link><Link href="/releases">Public release calendar</Link></div>
   </div>}
   {selected==='marketplace'&&<MarketplaceOrders params={params} adminId={user.id}/>}
   {selected==='support'&&<CustomerSupport filter={params.supportFilter}/>}
   {selected==='users'&&<>
     <AdminUsersEarningsDirectory params={params}
       renderModeration={async target=>{
         if(target.id===user.id)return <p className="muted text-sm">This administrator account is protected.</p>;
         const {data,error}=await admin().rpc('marketplace_restriction_state',{p_user:target.id});
         if(error||!data)return <p role="alert">Account restrictions are temporarily unavailable.</p>;
         return <AdminTimedRestrictions userId={target.id} initial={data as RestrictionState}/>;
       }}
       renderListingControl={listingId=><AdminRemoveListing listingId={listingId} compact/>}/>
     <UsersSettings designation={params.designation}/>
   </>}
   {selected==='moderation'&&<div className="space-y-4">
     {communityEnabled()&&<Link className="button min-h-11" href="/admin/community">Community™ Moderation</Link>}
     <AdminActiveLiveRooms/>
     <AdminListingFeed/>
     <ModerationHistory rawTarget={params.auditTarget} rawId={params.auditId}/>
   </div>}
   </section>
 </main>;
}
