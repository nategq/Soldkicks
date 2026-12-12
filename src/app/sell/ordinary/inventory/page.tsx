import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {admin,viewer} from '@/lib/server';
import {ordinarySettings} from '@/lib/ordinary-buy-now-runtime';
import InventoryEditor from './editor';

export default async function OrdinaryInventory(){
  const config=ordinarySettings();
  if(!config)notFound();
  const user=await viewer();
  if(!user?.email_confirmed_at||user.is_anonymous)redirect('/login');
  const store=admin();
  const [items,orders]=await Promise.all([
    store.from('sneaker_listings').select('id,status,brand,model_name,size_system,footwear_sizing,us_size,main_color,condition,box_status,price_cents')
      .eq('seller_id',user.id).eq('ordinary_buy_now',true).order('created_at',{ascending:false}).limit(50),
    store.from('ordinary_buy_now_orders').select('id,title,state,tracking_number,pickup_at,hold_reason,paid_at')
      .eq('seller_id',user.id).eq('livemode',config.livemode).not('paid_at','is',null).order('paid_at',{ascending:false}).limit(50)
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
    {orders.data.map(order=><article key={order.id} className="panel space-y-2"><h3>{order.title}</h3>
      <p>{order.hold_reason?'On hold for support review':order.pickup_at?'Paid · carrier pickup verified':'Paid · carrier pickup not yet verified'}</p>
      {order.tracking_number&&<p>Tracking: {order.tracking_number}</p>}</article>)}
  </section>;
}
