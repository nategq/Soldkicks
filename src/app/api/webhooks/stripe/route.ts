import {notifyOrder} from '@/lib/email';
import {recordRefund} from '@/lib/order-refund';
import type Stripe from 'stripe';
import {admin,stripe,sellerReady} from '@/lib/server';

export async function POST(request:Request) {
  const billing=stripe();
  let event:Stripe.Event;
  try {
    const body=await request.text();
    const signature=request.headers.get('stripe-signature') || '';
    try {
      event=billing.webhooks.constructEvent(body,signature,process.env.STRIPE_WEBHOOK_SECRET!);
      if(event.account) throw new Error('Expected a platform event');
    } catch {
      event=billing.webhooks.constructEvent(body,signature,process.env.STRIPE_CONNECT_WEBHOOK_SECRET!);
      if(!event.account || event.type!=='account.updated' || event.account!==event.data.object.id) {
        return new Response('Incorrect Connect event',{status:400});
      }
    }
    if (event.livemode!==(process.env.STRIPE_MODE==='live')) return new Response('Incorrect Stripe mode',{status:400});
  } catch { return new Response('Invalid signature',{status:400}); }
  const client=admin();
  try {
    if (event.type==='checkout.session.completed') {
      const session=event.data.object;
      if (session.mode==='payment' && session.payment_status==='paid' && session.metadata?.order_id) {
        const legacy=session as typeof session & {shipping_details?: Stripe.Checkout.Session.CollectedInformation.ShippingDetails};
        const shipping=session.collected_information?.shipping_details ?? legacy.shipping_details ?? null;
        if (session.currency!=='usd') throw new Error('Unexpected order currency');
        const {error}=await client.rpc('complete_order_checkout',{
          p_order:session.metadata.order_id,p_session:session.id,p_amount:session.amount_total,
          p_shipping:shipping,
          p_buyer_name:session.customer_details?.name ?? shipping?.name ?? null,
          p_email:session.customer_details?.email ?? session.customer_email ?? null,
        });
        if (error) throw error;
        await notifyOrder(session.metadata.order_id, 'purchase');
      }
    }
    if (event.type==='checkout.session.expired' && event.data.object.mode==='payment' && event.data.object.metadata?.order_id) {
      const session=event.data.object;
      const {error}=await client.from('orders').update({status:'expired'}).eq('id',session.metadata?.order_id).eq('status','pending');
      if (error) throw error;
    }
    if (event.type==='setup_intent.succeeded' || event.type==='payment_method.attached' || event.type==='payment_method.detached') {
      const object=event.data.object;
      const previous=event.type==='payment_method.detached'?event.data.previous_attributes?.customer:null;
      const customer=previous || object.customer;
      const id=typeof customer==='string'?customer:customer?.id;
      if (id) {
        const methods=await billing.paymentMethods.list({customer:id,type:'card',limit:1});
        const {error}=await client.from('marketplace_profiles').update({has_payment_method:methods.data.length>0}).eq('stripe_customer_id',id);
        if (error) throw error;
      }
    }
    if (event.type==='refund.updated' || event.type==='refund.failed' || event.type==='refund.created') {
      const refund=await billing.refunds.retrieve(event.data.object.id);
      const id=refund.metadata?.order_id;
      if (id) {
        const linked=await client.from('refund_cases').select('order_id').eq('order_id',id).eq('refund_id',refund.id).maybeSingle();
        if (linked.error) throw linked.error;
        if (linked.data) await recordRefund(id,refund);
      }
    }
    if (event.type==='account.updated') {
      const connected=await billing.accounts.retrieve(event.data.object.id);
      const {error}=await client.from('marketplace_profiles').update({seller_verified:sellerReady(connected)})
        .eq('stripe_account_id',connected.id).eq('id',connected.metadata?.profile_id || '00000000-0000-0000-0000-000000000000');
      if (error) throw error;
    }
    return Response.json({received:true});
  } catch (error) {
    console.error(error);
    return new Response('Retry event',{status:500});
  }
}
