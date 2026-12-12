import OrdinarySandboxWorkspace from '@/app/sell/ordinary-sandbox/Workspace';
import {isOrdinarySandboxWorkspaceActor} from '@/lib/ordinary-seller-sandbox-entry';
import SignedInAccountLabel from '@/components/SignedInAccountLabel';
import {accountIdentity} from '@/lib/signed-in-account';
import SellerSetupStatus from '@/components/SellerSetupStatus';
import {canShowPrivateSellerSetup} from '@/lib/seller-setup-entry';
import DashboardStudio from '@/components/DashboardStudio';
import VaultShortcut from '@/components/VaultShortcut';
import {loadDashboardStudio} from '@/lib/dashboard-studio-store';
import {footwearLibraryEnabled,footwearLibraryPath} from '@/lib/footwear-library-rollout';
import {listingVariantsPreview} from '@/lib/listing-variant-rollout';
import {independentSellerOnboardingEnabled} from '@/lib/seller-country';
import {sellerDashboardAccess} from '@/lib/seller-dashboard-access';
import Link from 'next/link';
import SellerDrawer from '@/components/SellerDrawer';
import DashboardMailLink from '@/components/DashboardMailLink';
import PostedSneakers from '@/app/profile/PostedSneakers';
import StorefrontDropInbox from './StorefrontDropInbox';
import {readStorefrontDropInbox} from '@/lib/storefront-drop-worker';
import {loadInventory,loadSuppressedStorefrontStarts} from '@/lib/studio-inventory';
import PayoutButton from './PayoutButton';
import {redirect} from 'next/navigation';
import LivePaymentRecovery from '@/components/LivePaymentRecovery';
import OrderAddress, {hasShippingAddress} from '@/components/OrderAddress';
import OrderSneaker from '@/components/OrderSneaker';
import DropshipFulfillmentForm,{SupplierOrderSummary} from '@/components/DropshipFulfillmentForm';
import {loadSupplierOrders} from '@/lib/supplier-orders';
import OrderTracking from '@/components/OrderTracking';
import {markAsShipped} from '@/app/orders/[id]/fulfillment';
import {dollars} from '@/lib/market';
import {orderStatusLabel, paidOrderStatuses, shippingCarriers} from '@/lib/orders';
import {db, viewer} from '@/lib/server';

export const metadata = {title: 'Seller Dashboard'};

const feedback: Record<string, string> = {
  saved: 'Order marked as shipped.',
  invalid: 'Enter a valid tracking number for the selected carrier.',
  unavailable: 'The order could not be marked as shipped. Refresh your orders and try again.',
};

export default async function SellerDashboard({searchParams}: {searchParams: Promise<{shipping?: string;view?:string}>}) {
  const user = await viewer();
  if (!user) redirect('/login');
  if(await isOrdinarySandboxWorkspaceActor(user))return <OrdinarySandboxWorkspace user={user} view="studio"/>;

  const client = await db();
  const access=await sellerDashboardAccess(client,user.id).catch(()=> 'buyer');
  if(access==='buyer')redirect('/profile?view=seller');
  const {shipping,view}=await searchParams;
  const onboardingOpen=independentSellerOnboardingEnabled(process.env);
  const studio=await loadDashboardStudio(client,user.id,'seller',access==='verified');
  if(view==='listings'&&!shipping){
    const [listings,dropNotices,suppressed]=await Promise.all([loadInventory(client,user.id,false,listingVariantsPreview()),readStorefrontDropInbox().catch(()=>[]),loadSuppressedStorefrontStarts(client)]);
    return <section className="space-y-5">
      <DashboardStudio initial={studio} heading={<>
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3"><SellerDrawer sellerId={user.id} active="/sell?view=listings" canTrade={access==='verified'}/><h1>My Listings</h1></div>
        <div className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1">{footwearLibraryEnabled()&&<Link href={footwearLibraryPath} className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">SoldKicks Footwear Library™</Link>}<DashboardMailLink/><Link href="/profile" className="button min-h-11">Buyer Dashboard</Link></div>
      </div>
      <SignedInAccountLabel account={accountIdentity(user)}/>
      </>}>
      <StorefrontDropInbox initial={dropNotices}/>
      <LivePaymentRecovery/>
      <PostedSneakers listings={listings} suppressedIds={suppressed} variantsEnabled={listingVariantsPreview()}/>
      </DashboardStudio>
    </section>;
  }
  const [{data: orders, error}, addresses, stats, privateSetup] = await Promise.all([
    client.from('orders').select('id,status,amount_cents,sneaker_title,sneaker_size,sneaker_size_system,sneaker_footwear_sizing,sneaker_photo,listing_apparel_size,is_dropship,shipping_carrier,tracking_number,shipped_at')
      .eq('seller_id', user.id).eq('is_official',false).in('status', paidOrderStatuses).order('created_at', {ascending: false}),
    client.rpc('seller_order_addresses'),
    client.rpc('my_storefront_stats').maybeSingle<{visiting_sessions:number;paid_sales:number}>(),
    onboardingOpen?false:canShowPrivateSellerSetup(user),
  ]);
  const supplierRecords=await loadSupplierOrders(user.id,false,(orders??[]).filter(o=>o.is_dropship).map(o=>o.id));
  const addressByOrder = new Map<string, Parameters<typeof OrderAddress>[0]['shipping']>(
    (addresses.data ?? []).map((row: {order_id: string; shipping: Parameters<typeof OrderAddress>[0]['shipping']}) => [row.order_id, row.shipping]),
  );

  return <section className="space-y-5">
    <DashboardStudio initial={studio} heading={<>
    <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3"><SellerDrawer sellerId={user.id} active="/sell" canTrade={access==='verified'}/><h1>Orders &amp; Payouts</h1></div>
      <div className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1">{footwearLibraryEnabled()&&<Link href={footwearLibraryPath} className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">SoldKicks Footwear Library™</Link>}<DashboardMailLink/><Link href="/profile" className="button min-h-11">Buyer Dashboard</Link></div>
    </div>
    <SignedInAccountLabel account={accountIdentity(user)}/>
    {!onboardingOpen&&<SellerSetupStatus privateSetup={privateSetup} existingSeller={access==='verified'&&!privateSetup}/>}
    </>}>
    {stats.data&&<section aria-label="Storefront activity" className="grid gap-3 sm:grid-cols-2">
      <div className="panel"><h2>Store visitors</h2><p className="text-2xl font-semibold">{stats.data.visiting_sessions}</p><p className="muted text-sm">Unique browsing sessions in the last 30 days</p></div>
      <div className="panel"><h2>Paid sales</h2><p className="text-2xl font-semibold">{stats.data.paid_sales}</p><p className="muted text-sm">All-time orders after recorded full refunds · live payments</p></div>
    </section>}
    <LivePaymentRecovery/>
    <VaultShortcut/>
    <section id="orders-shipping" className="panel space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2>My Orders &amp; Shipping</h2>
        {onboardingOpen&&(access==='verified'?<PayoutButton/>:<Link href="/profile?view=seller" className="underline">Set up seller payouts</Link>)}
      </div>
      <p className="muted text-sm">Independent-seller marketplace fee: <strong>7%</strong> when enabled; payment processing fees are separate. {onboardingOpen?'See your Stripe account for current verification and payout requirements.':null}</p>
      {shipping && Object.hasOwn(feedback, shipping) && <p role="status">{feedback[shipping]}</p>}
      {(error || addresses.error) && <p role="alert">Some order information is temporarily unavailable.</p>}
      {!error && !orders?.length && <p className="muted">No paid orders yet.</p>}
      <ul className="divide-y divide-zinc-800">{orders?.map(order => {
        const address = addressByOrder.get(order.id);
        return <li key={order.id} className="space-y-3 py-4">
          <OrderSneaker item={order}/>
          <p className="break-all">Order {order.id}</p>
          <p>{dollars(order.amount_cents)} · {orderStatusLabel(order.status)} <span className="ml-2 rounded border border-zinc-600 px-2 py-1 text-sm">Payment verified</span>{order.is_dropship&&<span className="ml-2 rounded border border-orange-400/60 px-2 py-1 text-sm">Dropship order</span>}</p>
          <SupplierOrderSummary supplier={supplierRecords.get(order.id)}/>
          <div><h4 className="font-semibold">Ship to</h4><OrderAddress shipping={address}/></div>
          {order.shipping_carrier && order.tracking_number && <OrderTracking carrier={order.shipping_carrier} tracking={order.tracking_number}/>}
          {order.shipped_at && <p>Shipped {new Date(order.shipped_at).toLocaleDateString('en-US', {timeZone: 'UTC'})} UTC</p>}
          {(order.status === 'paid' || order.status === 'awaiting_shipment') && hasShippingAddress(address) &&
            (order.is_dropship?<DropshipFulfillmentForm orderId={order.id} source="seller"/>:<form action={markAsShipped.bind(null, order.id)} className="flex flex-wrap items-end gap-3">
              <label>Shipping carrier<select name="carrier" required defaultValue="">
                <option value="" disabled>Choose a carrier</option>
                {shippingCarriers.map(carrier => <option key={carrier}>{carrier}</option>)}
              </select></label>
              <label>Tracking number<input name="tracking" required maxLength={48} spellCheck={false} autoComplete="off"/></label>
              <button>Mark as Shipped</button>
            </form>)}
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Link href={'/orders/' + order.id} className="underline">Messages &amp; order help</Link>
            <Link href={'/orders/' + order.id + '#sale-breakdown'} className="underline">View sale breakdown</Link>
          </div>
        </li>;
      })}</ul>
    </section>
    </DashboardStudio>
  </section>;
}
