import {buyerReviewTags} from '@/lib/verified-buyer-review';
import {buyerReviewStates} from '@/lib/verified-buyer-review-server';
import {orderStatusLabel,paidOrderStatuses} from '@/lib/orders';
import Link from 'next/link';
import OrderTracking from '@/components/OrderTracking';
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
  const {data:order,error}=await client.from('orders').select('id,buyer_id,seller_id,amount_cents,status,shipping_carrier,tracking_number')
    .eq('id',id).in('status',paidOrderStatuses).maybeSingle();
  if (error) throw error;
  if (!order || (order.buyer_id!==user.id && order.seller_id!==user.id)) notFound();
  const [thread,claim]=await Promise.all([
    client.from('order_messages').select('id,author_id,body,created_at').eq('order_id',id).order('created_at'),
    client.from('refund_cases').select('reason,details,status,decision_note').eq('order_id',id).maybeSingle(),
  ]);
  if (thread.error || claim.error) throw thread.error || claim.error;
  const buyer=order.buyer_id===user.id;
  const review=buyer&&order.status==='delivered'?(await buyerReviewStates(client,[id])).get(id):undefined;
  const feedback=await searchParams;
  return <article className="mx-auto max-w-2xl space-y-5">
    <Link href="/profile?view=purchases">← Orders</Link><h1>Order help</h1>
    <p>Order {id.slice(0,8)} · {dollars(order.amount_cents)}</p>
    <section aria-label="Order tracking" className="panel space-y-2"><h2>Order tracking</h2>
      <p>{orderStatusLabel(order.status)}</p>
      {order.shipping_carrier&&order.tracking_number&&<OrderTracking carrier={order.shipping_carrier} tracking={order.tracking_number}/>}
    </section>
    {feedback.receipt&&<p role="status">The Stripe receipt is temporarily unavailable.</p>}
    {feedback.error&&!feedback.error.startsWith('review')&&<p role="alert">Your entry could not be saved. Refresh the order and try again.</p>}
    <section className="panel space-y-4"><h2>Message the {buyer?'seller':'buyer'}</h2>
      <p>Only you and the other person on this order can read this conversation.</p>
      <ul className="space-y-3">{thread.data.map(message=><li key={message.id}>
        <strong>{message.author_id===user.id?'You':buyer?'Seller':'Buyer'}</strong>
        <p className="whitespace-pre-wrap break-words">{message.body}</p></li>)}</ul>
      <form action={sendMessage.bind(null,id)} className="space-y-2">
        <label>Message<textarea name="body" required maxLength={2000}/></label><button>Send message</button>
      </form><Link href={'/orders/'+id} className="underline">Refresh conversation</Link>
    </section>
    {buyer&&<section id="review-seller" className="panel space-y-3"><h2>Review your purchase</h2>
      {feedback.error?.startsWith('review')&&<p role="alert">{feedback.error==='review-input'
        ?'Choose a star rating and keep personal contact details and links out of your public comment.'
        :'Your review could not be saved. Refresh your order and try again.'}</p>}
      {review==='submitted'?<p role="status">You’ve already reviewed this order.</p>:review==='eligible'?
        <form action={postReview.bind(null,id)} className="space-y-3">
          <p className="muted text-sm">One public review per delivered purchase. Your account name and order details aren’t shared.</p>
          <fieldset><legend className="font-semibold">Star rating</legend><div className="flex flex-wrap gap-2">
            {[1,2,3,4,5].map(n=><label key={n} className="cursor-pointer">
              <input type="radio" name="rating" value={n} required aria-label={n+' '+(n===1?'star':'stars')} className="peer sr-only"/>
              <span className="flex min-h-11 items-center gap-1 rounded-full border border-zinc-600 px-3 peer-checked:border-[#F58426] peer-checked:text-[#F58426] peer-focus-visible:ring-2 peer-focus-visible:ring-[#F58426]">
                <span aria-hidden="true">★</span>{n}
              </span>
            </label>)}</div></fieldset>
          <fieldset><legend className="font-semibold">What went well? (optional)</legend><div className="flex flex-wrap gap-2">
            {buyerReviewTags.map(([key,label])=><label key={key} className="cursor-pointer">
              <input type="checkbox" name="tags" value={key} className="peer sr-only"/>
              <span className="flex min-h-11 items-center rounded-full border border-zinc-600 px-3 text-sm peer-checked:border-[#006BB6] peer-checked:bg-[#103e64] peer-focus-visible:ring-2 peer-focus-visible:ring-[#F58426]">{label}</span>
            </label>)}</div></fieldset>
          <label>Public comment (optional)<textarea name="body" maxLength={1200} rows={3} placeholder="Share your experience. Don’t include contact or order details."/></label>
          <button className="primary">Publish review</button>
        </form>:<p className="muted text-sm">{order.status==='delivered'
          ?'A verified review isn’t available for this order.':'Reviews open once your order is delivered.'}</p>}
    </section>}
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
