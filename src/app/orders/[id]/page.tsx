import {orderStatusLabel,paidOrderStatuses} from '@/lib/orders';
import Link from 'next/link';
import OrderTracking from '@/components/OrderTracking';
import OrderSneaker from '@/components/OrderSneaker';
import {notFound, redirect} from 'next/navigation';
import {db, viewer} from '@/lib/server';
import {dollars} from '@/lib/market';
import {postReview} from './post-review';
import {sendMessage, submitClaim} from './actions';

export default async function OrderHelp({params,searchParams}: {
  params:Promise<{id:string}>; searchParams:Promise<{error?:string;receipt?:string}>
}) {
  const {id}=await params;
  const user=await viewer();
  if (!user) redirect('/login');
  const client=await db();
  const {data:order,error}=await client.from('orders').select('id,buyer_id,seller_id,amount_cents,quantity,status,shipping_carrier,tracking_number,sneaker_title,sneaker_size,sneaker_size_system,sneaker_footwear_sizing,sneaker_footwear_category,sneaker_photo,listing_apparel_size')
    .eq('id',id).in('status',paidOrderStatuses).maybeSingle();
  if (error) throw error;
  if (!order || (order.buyer_id!==user.id && order.seller_id!==user.id)) notFound();
  const [thread,claim]=await Promise.all([
    client.from('order_messages').select('id,author_id,body,created_at').eq('order_id',id).order('created_at'),
    client.from('refund_cases').select('reason,details,status,decision_note').eq('order_id',id).maybeSingle(),
  ]);
  if (thread.error || claim.error) throw thread.error || claim.error;
  const buyer=order.buyer_id===user.id;
  const review=buyer?await client.rpc('order_review_exists',{p_order:id}):null;
  if(review?.error) throw review.error;
  const feedback=await searchParams;
  return <article className="mx-auto max-w-2xl space-y-5">
    <Link href="/profile">← Orders</Link><h1>Order help</h1>
    <OrderSneaker item={order}/>
    <p>Order {id.slice(0,8)} · {dollars(order.amount_cents)}{order.quantity>1?' · '+order.quantity+' pairs':''}</p>
    <section aria-label="Order tracking" className="panel space-y-2"><h2>Order tracking</h2>
      <p>{orderStatusLabel(order.status)}</p>
      {order.shipping_carrier&&order.tracking_number&&<OrderTracking carrier={order.shipping_carrier} tracking={order.tracking_number}/>}
    </section>
    {feedback.receipt&&<p role="status">The Stripe receipt is temporarily unavailable.</p>}
    {feedback.error&&<p role="alert">Your entry could not be saved. Refresh the order and try again.</p>}
    <section className="panel space-y-4"><h2>Message the {buyer?'seller':'buyer'}</h2>
      <p>Only you and the other person on this order can read this conversation.</p>
      <ul className="space-y-3">{thread.data.map(message=><li key={message.id}>
        <strong>{message.author_id===user.id?'You':buyer?'Seller':'Buyer'}</strong>
        <p className="whitespace-pre-wrap break-words">{message.body}</p></li>)}</ul>
      <form action={sendMessage.bind(null,id)} className="space-y-2">
        <label>Message<textarea name="body" required maxLength={2000}/></label><button>Send message</button>
      </form><Link href={'/orders/'+id} className="underline">Refresh conversation</Link>
    </section>
    {buyer&&<section className="panel space-y-3"><h2>Review your seller</h2>
      {review?.data?<p>Your review is published on the seller’s profile.</p>:<form action={postReview.bind(null,id)} className="space-y-3">
        <label>Rating<select name="rating" required defaultValue=""><option disabled value="">Choose a rating</option>{[5,4,3,2,1].map(n=><option key={n} value={n}>{n} / 5</option>)}</select></label>
        <label>Public review<textarea name="body" maxLength={1200} required/></label><button>Publish review</button>
      </form>}</section>}
    {buyer&&<section className="panel space-y-3"><h2 id="report-a-problem">{claim.data?'Refund request':'Report a problem'}</h2>
      {claim.data?<><p>{claim.data.reason} · <strong>{claim.data.status}</strong></p>
        <p className="break-words">{claim.data.details}</p>{claim.data.decision_note&&<p>Sold Kicks: {claim.data.decision_note}</p>}</>:
        <form action={submitClaim.bind(null,id)} className="space-y-3"><p>Send your request directly to Sold Kicks for review.</p>
        <label>What happened?<select name="reason" required defaultValue=""><option value="" disabled>Choose a reason</option>
        {['Never arrived','Arrived damaged','Suspected counterfeit','Materially different from listing'].map(reason=><option key={reason}>{reason}</option>)}</select></label>
        <label>Details<textarea name="details" maxLength={2000} required/></label><button>Submit refund request</button></form>}
    </section>}
  </article>;
}
