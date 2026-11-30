import type Stripe from 'stripe';
import {admin} from './server';

export async function recordRefund(orderId:string,refund:Stripe.Refund) {
  const status=refund.status==='succeeded'?'Refunded':
    ['failed','canceled','requires_action'].includes(refund.status??'')?'Needs attention':'Processing';
  const {error}=await admin().from('refund_cases').update({status,refund_id:refund.id})
    .eq('order_id',orderId).in('status',['Processing','Needs attention']);
  if (error) throw error;
}
