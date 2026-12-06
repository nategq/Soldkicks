import {db} from '@/lib/server';
import {buyerReviewStates} from '@/lib/verified-buyer-review-server';
import type {FootwearSizing} from '@/lib/footwear-sizing';
import Link from 'next/link';
import OrderSneaker from '@/components/OrderSneaker';
import OrderTracking from '@/components/OrderTracking';
import {paidOrderStatuses, orderStatusLabel} from '@/lib/orders';
import {dollars} from '@/lib/market';
import {confirmDelivery} from '@/app/orders/[id]/fulfillment';
import {OrderPayment} from './actions';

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

export default async function Purchases({orders, unavailable, delivery}: {
  orders: Purchase[] | null; unavailable: boolean; delivery?: string;
}) {
  const delivered=orders?.filter(order=>order.status==='delivered'&&!order.official_variant_sandbox).map(order=>order.id)??[];
  const reviews=delivered.length?await buyerReviewStates(await db(),delivered):new Map();
  return <section id="purchases" className="panel space-y-3 border-[#006BB6]/35 bg-zinc-900/85">
    <h2>My Purchases</h2>
    <p className="muted text-sm">See what you bought and check its delivery status.</p>
    {delivery && <p role="status">{delivery === 'saved' ? 'Delivery confirmed.' : 'Delivery could not be confirmed. Refresh your purchases and try again.'}</p>}
    {unavailable && <p role="alert">Purchases are temporarily unavailable.</p>}
    {!unavailable && !orders?.length && <p className="muted">No purchases yet.</p>}
    <ul className="divide-y divide-zinc-800">{orders?.map(order => {
      const verified = paidOrderStatuses.includes(order.status);
      const seller = Array.isArray(order.seller) ? order.seller[0] : order.seller;
      const claim = Array.isArray(order.refund_cases) ? order.refund_cases[0] : order.refund_cases;
      const orderUrl = '/orders/' + order.id;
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
            <a className="button" href={orderUrl + '/receipt'}>Payment receipt</a>
            <Link className="button" href={orderUrl}>Order help</Link>
            {reviews.get(order.id)==='eligible'&&<Link className="button" href={orderUrl+'#review-seller'}>Leave a Review</Link>}
            {reviews.get(order.id)==='submitted'&&<span className="muted self-center text-sm">Review submitted</span>}
            <Link className="button" href={orderUrl + '#report-a-problem'}>Report a Problem</Link>
          </>}
          {order.status === 'shipped' && <form action={confirmDelivery.bind(null, order.id)}><button>Confirm Delivery</button></form>}
        </div>
      </li>;
    })}</ul>
  </section>;
}
