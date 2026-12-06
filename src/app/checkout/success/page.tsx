import type {Metadata} from 'next';
import Link from 'next/link';
import {configured,db,viewer} from '@/lib/server';
import {paidOrderStatuses} from '@/lib/orders';
import {orderStripeMode} from '@/lib/official-checkout-policy';
import {isBagId} from '@/lib/shopping-bag';
import OrderBagCleanup from './order-bag-cleanup';

export const metadata:Metadata={title:'Checkout Status | SoldKicks',robots:{index:false,follow:false}};
export default async function CheckoutSuccess({searchParams}:PageProps<'/checkout/success'>){
  const {order}=await searchParams;
  const user=configured()?await viewer():null;
  let ownOrder:{id:string;listing_id:string|null;status:string;payment_livemode:boolean|null;stripe_session_id:string|null}|null=null;
  if(user&&isBagId(order)){
    const client=await db();
    const {data}=await client.from('orders').select('id,listing_id,status,payment_livemode,stripe_session_id')
      .eq('id',order).eq('buyer_id',user.id).maybeSingle();
    ownOrder=data;
  }
  let liveOrder=false;
  try{if(ownOrder)liveOrder=orderStripeMode(ownOrder)===true;}catch{/* Missing or mismatched payment mode must not claim confirmation. */}
  const paid=Boolean(liveOrder&&ownOrder&&paidOrderStatuses.includes(ownOrder.status));
  const pending=ownOrder?.status==='pending';
  return <section className="panel mx-auto max-w-xl space-y-4">
    <h1>{paid?'Order Confirmed':pending?'Payment Processing':'Checkout Status'}</h1>
    <p>{paid?'Your payment is confirmed. Follow shipping and tracking in Buyer Studio.':
      pending?'We have not confirmed payment yet. Check Buyer Studio for an update before trying to pay again.':
      !user?'Sign in to check the status of your order in Buyer Studio.':'We could not verify a completed live order from this link. Check Buyer Studio for your current orders.'}</p>
    {paid&&ownOrder?.listing_id&&<OrderBagCleanup orderId={ownOrder.id} listingId={ownOrder.listing_id}/>}
    <div className="flex flex-wrap gap-2">
      <Link href={user?'/profile?view=purchases':'/login'} className="button primary min-h-11">{user?'Track in Buyer Studio':'Sign In'}</Link>
      <Link href="/marketplace?tab=sneakers" className="button min-h-11">Continue Shopping</Link>
      {!paid&&<Link href="/cart" className="button min-h-11">Back to Shopping Bag</Link>}
    </div>
  </section>;
}
