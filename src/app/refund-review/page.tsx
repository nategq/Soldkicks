import {notFound} from 'next/navigation';
import {db,viewer} from '@/lib/server';
import {review} from './review';

export default async function ReviewQueue({searchParams}:{searchParams:Promise<{error?:string}>}) {
  const user=await viewer();
  if (!user) notFound();
  const client=await db();
  const staff=await client.from('refund_reviewers').select('user_id').eq('user_id',user.id).maybeSingle();
  if (!staff.data) notFound();
  const cases=await client.from('refund_cases').select('order_id,reason,details,status,decision_note').order('created_at',{ascending:false});
  if (cases.error) throw cases.error;
  return <section className="mx-auto max-w-2xl space-y-5"><h1>Refund review</h1>
    {(await searchParams).error&&<p role="alert">Could not complete the request. Check the case status and Stripe before retrying.</p>}
    {!cases.data.length&&<p>No requests yet.</p>}
    {cases.data.map(item=><article key={item.order_id} className="panel space-y-3">
      <h2>{item.reason}</h2><p>Order {item.order_id} · {item.status}</p><p className="break-words">{item.details}</p>
      {item.decision_note&&<p>{item.decision_note}</p>}
      {item.status==='Submitted'&&<form action={review.bind(null,item.order_id)} className="space-y-2">
        <label>Decision for buyer<textarea required maxLength={1000} name="note"/></label>
        <button name="decision" value="approve">Approve full refund</button> <button name="decision" value="decline">Decline</button>
      </form>}
      {['Processing','Needs attention'].includes(item.status)&&<form action={review.bind(null,item.order_id)}>
        <button name="decision" value="sync">Check approved refund with Stripe</button></form>}
    </article>)}</section>;
}