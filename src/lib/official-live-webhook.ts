import 'server-only';
import type Stripe from 'stripe';
import {officialFirstSaleCardOnly,officialFirstSaleCents,officialFirstSaleListing,officialFirstSaleShippingDigest} from './official-first-sale.mjs';
import {z} from 'zod';
import {notifyOrder} from './email';
import {matchesOfficialLiveOrder} from './official-checkout-policy';
import {officialPayment,syncOfficialPayment} from './official-payment';
import {recordRefund} from './order-refund';
import {admin,stripeForMode} from './server';

export async function handleOfficialLiveWebhook(event:Stripe.Event){
  const client=admin();
  async function lookup(id:string|undefined){
    if(!z.uuid().safeParse(id).success)return null;
    const {data,error}=await client.from('orders')
      .select('id,listing_id,is_official,payment_livemode,fee_cents,stripe_account_id,stripe_session_id,amount_cents')
      .eq('id',id!).maybeSingle();
    if(error)throw error;
    return data&&matchesOfficialLiveOrder(data)?data:null;
  }
  if(event.type==='checkout.session.completed'||event.type==='checkout.session.async_payment_succeeded'||event.type==='checkout.session.expired'){
    const session=event.data.object;
    if(session.mode!=='payment'||!session.livemode)return;
    const order=await lookup(session.metadata?.order_id);
    // A session not yet bound was never returned to a retail buyer.
    if(!order||order.stripe_session_id!==session.id||session.currency!=='usd'||session.amount_total!==order.amount_cents)return;
    if(event.type==='checkout.session.expired'){
      if(session.status!=='expired'||session.payment_status!=='unpaid')return;
      const result=await client.from('orders').update({status:'expired'}).eq('id',order.id)
        .eq('status','pending').eq('is_official',true).eq('payment_livemode',true).eq('stripe_session_id',session.id);
      if(result.error)throw result.error;
      return;
    }
    if(session.payment_status!=='paid')return;
    if(typeof session.payment_intent!=='string')throw new Error('Missing Official payment intent');
    const payment=await officialPayment(stripeForMode(true),session.payment_intent);
    if(!payment||payment.orderId!==order.id||!payment.intent.livemode||payment.intent.status!=='succeeded'||
      payment.intent.amount_received!==order.amount_cents) throw new Error('Official payment mismatch');
    const legacy=session as typeof session & {shipping_details?:Stripe.Checkout.Session.CollectedInformation.ShippingDetails};
    const collected=session.collected_information?.shipping_details??legacy.shipping_details??null;
    const pin=session.metadata?.official_shipping_digest;
    const pinned=payment.intent.shipping;
    if((pin||payment.intent.metadata.official_shipping_digest)&&
      (!pin||!/^[a-f0-9]{64}$/.test(pin)||order.listing_id!==officialFirstSaleListing||
      order.amount_cents!==officialFirstSaleCents||!officialFirstSaleCardOnly(session.payment_method_types)||collected||!pinned||payment.intent.metadata.official_shipping_digest!==pin||
      officialFirstSaleShippingDigest(pinned)!==pin))throw new Error('Official shipping proof mismatch');
    const shipping=pin?pinned:collected;
    const result=await client.rpc('complete_official_checkout',{
      p_order:order.id,p_session:session.id,p_amount:order.amount_cents,p_shipping:shipping,
      p_buyer_name:session.customer_details?.name??shipping?.name??null,p_email:session.customer_details?.email??session.customer_email??null,
      p_intent:payment.intent.id,p_livemode:true,p_processing_fee:payment.fee,p_refunded:payment.refunded,
    });
    if(result.error)throw result.error;
    if(result.data)await notifyOrder(order.id,'purchase');
    return;
  }

  if(event.type!=='charge.refunded'&&event.type!=='charge.updated'&&event.type!=='refund.updated'&&
     event.type!=='refund.created'&&event.type!=='refund.failed'&&event.type!=='payment_intent.succeeded')return;
  const object=event.data.object;
  const intent='payment_intent' in object?object.payment_intent:object.id;
  if(typeof intent!=='string'||(event.type==='payment_intent.succeeded'&&!event.data.object.metadata?.official_order_id))return;
  const billing=stripeForMode(true);
  const payment=await officialPayment(billing,intent);
  if(!payment||!payment.intent.livemode||payment.intent.status!=='succeeded')return;
  const order=await lookup(payment.orderId);
  if(!order?.stripe_session_id||payment.intent.amount_received!==order.amount_cents)return;
  const session=await billing.checkout.sessions.retrieve(order.stripe_session_id);
  if(!session.livemode||session.mode!=='payment'||session.metadata?.order_id!==order.id||
     session.currency!=='usd'||session.amount_total!==order.amount_cents||session.payment_intent!==payment.intent.id)return;
  await syncOfficialPayment(payment);
  if(event.type==='refund.updated'||event.type==='refund.created'||event.type==='refund.failed'){
    const refund=await billing.refunds.retrieve(event.data.object.id);
    if(refund.payment_intent!==intent||refund.metadata?.order_id!==order.id)return;
    const linked=await client.from('refund_cases').select('order_id').eq('order_id',order.id).eq('refund_id',refund.id).maybeSingle();
    if(linked.error)throw linked.error;
    if(linked.data)await recordRefund(order.id,refund);
  }
}
