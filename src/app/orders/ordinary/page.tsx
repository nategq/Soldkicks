import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {admin,viewer} from '@/lib/server';
import {dollars} from '@/lib/market';
import {ordinaryBuyerOrderStatus,ordinaryBuyerShipmentStatus} from '@/lib/ordinary-buyer-order-status';
import {ordinarySettings} from '@/lib/ordinary-buy-now-runtime';

export default async function OrdinaryPurchases(){
  const config=ordinarySettings();
  if(!config)notFound();
  const user=await viewer();
  if(!user?.email_confirmed_at||user.is_anonymous)redirect('/login');
  const {data,error}=await admin().from('ordinary_buy_now_orders')
    .select('id,title,state,total_cents,tracking_number,pickup_at,created_at,hold_reason')
    .eq('buyer_id',user.id).eq('livemode',config.livemode).order('created_at',{ascending:false}).limit(50);
  if(error)throw new Error('Ordinary orders are unavailable');
  return <main className="mx-auto max-w-3xl space-y-5">
    <h1>My Buy Now orders</h1>
    <p className="muted">Checkout returns here after a payment attempt. Confirmed payments appear after Stripe verifies them.</p>
    {data.length===0&&<p>No Buy Now orders yet.</p>}
    {data.map(order=>{
      const shipment=ordinaryBuyerShipmentStatus(order.state,order.hold_reason,order.tracking_number,order.pickup_at);
      return <article key={order.id} className="panel space-y-2"><h2>{order.title}</h2>
      <p>{dollars(order.total_cents)} · {ordinaryBuyerOrderStatus(order.state,order.hold_reason)}</p>
      {shipment&&<p>{shipment}</p>}
      {shipment&&order.tracking_number&&<p>Tracking: {order.tracking_number}</p>}
      <p><a className="underline" href={`mailto:support@soldkicks.com?subject=${encodeURIComponent('SoldKicks Buy Now order '+order.id)}`}>Get help with this order</a></p></article>;})}
    <Link className="underline" href="/marketplace">Back to marketplace</Link>
  </main>;
}
