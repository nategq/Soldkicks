import Link from 'next/link';
import {z} from 'zod';
import {notFound,redirect} from 'next/navigation';
import {admin,viewer} from '@/lib/server';
import {ordinarySettings} from '@/lib/ordinary-buy-now-runtime';
import InventoryEditor from './editor';
import ShipmentForm from './shipment-form';
import {sellerTrackingEnabled} from '@/lib/ordinary-shipment-submission';

const shipTo=z.object({
  name:z.string().min(1).max(256),
  address:z.object({
    line1:z.string().min(1).max(256),line2:z.string().max(256).nullish(),
    city:z.string().min(1).max(128),state:z.string().min(1).max(64),
    postal_code:z.string().min(1).max(24),country:z.literal('US'),
  }),
});
type SellerShipmentOrder={
  id:string;title:string;state:string;tracking_number:string|null;pickup_at:string|null;
  hold_reason:string|null;paid_at:string;shipping:unknown;seller_tracking_submitted_at?:string|null;
};
export default async function OrdinaryInventory(){
  const config=ordinarySettings();
  if(!config)notFound();
  const user=await viewer();
  if(!user?.email_confirmed_at||user.is_anonymous)redirect('/login');
  const store=admin();
  const canSubmitTracking=sellerTrackingEnabled();
  const columns=canSubmitTracking
    ? 'id,title,state,tracking_number,pickup_at,hold_reason,paid_at,shipping,seller_tracking_submitted_at'
    : 'id,title,state,tracking_number,pickup_at,hold_reason,paid_at,shipping';
  const [items,orders]=await Promise.all([
    store.from('sneaker_listings').select('id,status,brand,model_name,size_system,footwear_sizing,us_size,main_color,condition,box_status,price_cents')
      .eq('seller_id',user.id).eq('ordinary_buy_now',true).order('created_at',{ascending:false}).limit(50),
    store.from('ordinary_buy_now_orders').select(columns)
      .eq('seller_id',user.id).eq('livemode',config.livemode).not('paid_at','is',null).order('paid_at',{ascending:false}).limit(50)
      .overrideTypes<SellerShipmentOrder[],{merge:false}>()
  ]);
  if(items.error||orders.error)throw new Error('Ordinary inventory is unavailable');
  return <section className="mx-auto max-w-3xl space-y-6">
    <h1>My Buy Now listings</h1>
    <p className="flex gap-4"><Link href="/sell/post?ordinary=1" className="underline">Post sneakers</Link>
      <Link href="/sell/ordinary" className="underline">Seller setup</Link></p>
    {items.data.length===0&&<p>No Buy Now sneakers posted.</p>}
    {items.data.map(item=><InventoryEditor key={item.id} item={item}/>)}
    <h2>Buy Now orders</h2>
    {orders.data.length===0&&<p>No completed purchases.</p>}
    {orders.data.map(order=>{
      const destination=order.state==='paid'&&!order.hold_reason?shipTo.safeParse(order.shipping):null;
      const shipping=destination?.success?destination.data:null;
      return <article key={order.id} className="panel space-y-2"><h3>{order.title}</h3>
      <p>{order.hold_reason?'On hold for support review':order.pickup_at?'Paid · carrier pickup verified':'Paid · carrier pickup not yet verified'}</p>
      {order.tracking_number&&<p>Tracking: {order.tracking_number}</p>}
      {canSubmitTracking&&shipping&&!order.tracking_number&&('seller_tracking_submitted_at' in order&&order.seller_tracking_submitted_at?
        <p>Tracking submitted for review. Carrier pickup is not yet confirmed.</p>:<ShipmentForm orderId={order.id}/>)}
      {shipping&&<details><summary>Shipping address</summary><address className="not-italic">
        {shipping.name}<br/>{shipping.address.line1}<br/>
        {shipping.address.line2&&<>{shipping.address.line2}<br/></>}
        {shipping.address.city}, {shipping.address.state} {shipping.address.postal_code}
      </address></details>}</article>;})}
  </section>;
}
