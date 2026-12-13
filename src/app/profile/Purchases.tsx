import {buyerOrderActivity,buyerOrderActivityHref,buyerOrderFilters} from '@/lib/buyer-order-activity';
import type {FootwearSizing} from '@/lib/footwear-sizing';
import Link from 'next/link';
import OrderSneaker from '@/components/OrderSneaker';
import OrderTracking from '@/components/OrderTracking';
import {paidOrderStatuses, orderStatusLabel} from '@/lib/orders';
import {dollars} from '@/lib/market';
import {confirmDelivery} from '@/app/orders/[id]/fulfillment';
import {OrderPayment} from './actions';
import {buyerReceiptPath} from '@/lib/order-receipt-link.mjs';

type Purchase = {
  id: string;
  listing_id: string | null;
  seller_id: string;
  status: string;
  amount_cents: number;
  quantity?:number|null;
  unit_price_cents?:number|null;
  official_variant_sandbox?:boolean;
  sneaker_title: string | null;
  sneaker_size: number | null;
  sneaker_size_system: string | null;
  sneaker_footwear_sizing?: FootwearSizing | null;
  sneaker_photo: string | null;
  listing_apparel_size?: string | null;
  shipping_carrier: string | null;
  tracking_number: string | null;
  seller: {username: string} | {username: string}[] | null;
  refund_cases: {status: string} | {status: string}[] | null;
};

export default function Purchases({orders, unavailable, delivery, receiptOrderIds, purchaseStatus}: {
  orders: Purchase[] | null; unavailable: boolean; delivery?: string; receiptOrderIds: ReadonlySet<string>; purchaseStatus?: string;
}) {
  const activity=buyerOrderActivity(orders??[],purchaseStatus);
  return <section id="purchases" className="panel scroll-mt-24 space-y-3 border-[#006BB6]/35 bg-zinc-900/85">
    <h2>My Purchases</h2>
    <p className="muted text-sm">See what you bought and check its delivery status.</p>
    {delivery && <p role="status">{delivery === 'saved' ? 'Delivery confirmed.' : 'Delivery could not be confirmed. Refresh your purchases and try again.'}</p>}
    {unavailable && <p role="alert">Purchases are temporarily unavailable.</p>}
    {!unavailable && !orders?.length && <p className="muted">No purchases yet.</p>}
    {!unavailable && activity.counts.all>0 && <>
      <nav aria-label="Filter purchases by order status" className="flex flex-wrap gap-2">
        {buyerOrderFilters.map(({id,label})=><Link key={id} href={buyerOrderActivityHref(id)} prefetch={false}
          aria-current={id===activity.selected.id?'page':undefined}
          className={'button inline-flex min-h-11 items-center gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 '+(id===activity.selected.id?'border-[#529ad0] bg-[#142c46]':'')}>
          {label}<span className="tabular-nums">({activity.counts[id]})</span>
        </Link>)}
      </nav>
      {!activity.visible.length && <p className="muted">No orders match this status. <Link href={buyerOrderActivityHref('all')} className="underline">View all orders</Link></p>}
    </>}
    {!unavailable && activity.visible.length>0 && <ul className="divide-y divide-zinc-800">{activity.visible.map(order => {
      const verified = paidOrderStatuses.includes(order.status);
      const seller = Array.isArray(order.seller) ? order.seller[0] : order.seller;
      const claim = Array.isArray(order.refund_cases) ? order.refund_cases[0] : order.refund_cases;
      const orderUrl = '/orders/' + order.id;
      const pdf = receiptOrderIds.has(order.id) ? buyerReceiptPath(order.id) : null;
      return <li key={order.id} className="space-y-2 py-4">
        <OrderSneaker item={order}/>
        <p>Seller <Link href={'/sellers/' + order.seller_id} className="underline">{seller ? '@' + seller.username : 'storefront'}</Link></p>
        <p>{dollars(order.amount_cents)} · {orderStatusLabel(order.status)}{order.official_variant_sandbox?' · Sandbox test order':''}</p>
        {order.unit_price_cents!=null&&order.quantity!=null&&<p className="muted text-sm">{order.quantity} {order.quantity===1?'pair':'pairs'} · {dollars(order.unit_price_cents)} per pair</p>}
        {verified && <p>{claim?.status === 'Refunded' ? 'Payment refunded' : 'Payment verified'}</p>}
        {order.shipping_carrier && order.tracking_number && <OrderTracking carrier={order.shipping_carrier} tracking={order.tracking_number}/>}
        <div className="flex flex-wrap gap-2">
          {order.official_variant_sandbox&&<Link href={'/official-variant-sandbox?order='+encodeURIComponent(order.id)} className="button">Verify test order</Link>}
          {!order.official_variant_sandbox&&order.status === 'pending' && order.listing_id && <OrderPayment listingId={order.listing_id} label="Resume checkout"/>}
          {verified&&!order.official_variant_sandbox&&<>
            {pdf&&<a className="button primary min-h-11 inline-flex items-center" href={pdf}>Download proof of purchase</a>}
            <a className="button" href={orderUrl + '/receipt'}>Stripe payment receipt</a>
            <Link className="button" href={orderUrl}>Order help</Link>
            <Link className="button" href={orderUrl + '#report-a-problem'}>Report a Problem</Link>
          </>}
          {order.status === 'shipped' && <form action={confirmDelivery.bind(null, order.id)}><button>Confirm Delivery</button></form>}
        </div>
      </li>;
    })}</ul>}
  </section>;
}
