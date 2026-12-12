import type Stripe from 'stripe';
import {z} from 'zod';
import {admin,RequestError} from '@/lib/server';
import {ordinaryConfig,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {assertOrdinaryPaidSession,assertOrdinaryDirectIntent,ordinaryDirectFlow} from '@/lib/ordinary-buy-now-payments';
import {ordinaryAccountId} from '@/lib/ordinary-buy-now-onboarding';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';

export async function POST(request:Request) {
  try{
    const local=ordinaryConfig();
    if(new URL(request.url).origin!==local.origin)return new Response(null,{status:404});
    const secret=process.env.ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET;
    const signature=request.headers.get('stripe-signature');
    if(!secret?.startsWith('whsec_')||secret===process.env.ORDINARY_BUY_NOW_CONNECT_WEBHOOK_SECRET)
      return new Response(null,{status:503});
    const bytes=await readLimitedCarrierBody(request,256*1024);
    if(!bytes||!signature)return new Response(null,{status:400});
    let event:Stripe.Event;
    try{event=local.stripe.webhooks.constructEvent(bytes,signature,secret);}
    catch{return new Response(null,{status:400});}
    if(event.livemode!==local.livemode||!event.account||!ordinaryAccountId.test(event.account)||event.account===local.platformId)
      return new Response(null,{status:400});
    const stripeAccount=event.account;
    const db=admin();
    if(event.type==='checkout.session.completed'||event.type==='checkout.session.expired'){
      const expected=event.data.object;
      if(expected.metadata?.soldkicks_flow!==ordinaryDirectFlow)return new Response(null,{status:204});
      const orderId=z.uuid().parse(expected.metadata.soldkicks_order_id);
      const {data:o,error}=await db.from('ordinary_buy_now_orders').select('id,state,session_id,seller_id,destination,total_cents,livemode')
        .eq('id',orderId).eq('livemode',local.livemode).maybeSingle();
      // If Checkout delivered before its local binding, Stripe must retry.
      if(error||!o||o.session_id!==expected.id)return new Response(null,{status:503});
      if(o.destination!==stripeAccount)return new Response(null,{status:400});
      const {stripe}=await ordinaryRuntime();
      const session=await stripe.checkout.sessions.retrieve(o.session_id,{}, {stripeAccount});
      if(event.type==='checkout.session.expired'){
        if(session.id!==o.session_id||session.livemode!==o.livemode||session.client_reference_id!==o.id||
          session.metadata?.soldkicks_flow!==ordinaryDirectFlow||session.metadata?.soldkicks_destination!==stripeAccount||session.status!=='expired'||session.payment_status!=='unpaid')
          return new Response(null,{status:409});
        const result=await db.rpc('void_ordinary_buy_now',{p_order:o.id,p_session:o.session_id});
        return new Response(null,{status:result.error?503:204});
      }
      const order={id:o.id,sellerId:o.seller_id,destination:o.destination,totalCents:o.total_cents,
        merchandiseCents:o.total_cents,livemode:o.livemode};
      const intentId=assertOrdinaryPaidSession(order,o.session_id,event,session);
      const intent=await stripe.paymentIntents.retrieve(intentId,{}, {stripeAccount});
      const chargeId=assertOrdinaryDirectIntent(order,intent,intentId);
      const legacy=session as typeof session & {shipping_details?:Stripe.Checkout.Session.CollectedInformation.ShippingDetails};
      const shipping=session.collected_information?.shipping_details??legacy.shipping_details;
      if(!shipping?.address||shipping.address.country!=='US')return new Response(null,{status:409});
      const result=await db.rpc('settle_ordinary_buy_now',{
        p_order:o.id,p_session:o.session_id,p_intent:intentId,p_charge:chargeId,
        p_shipping:{name:shipping.name,address:shipping.address},
      });
      return new Response(null,{status:result.error?503:204});
    }
    if(event.type==='charge.refunded'||event.type==='charge.dispute.created'){
      const raw=event.type==='charge.refunded'?event.data.object.id:event.data.object.charge;
      const chargeId=typeof raw==='string'?raw:raw?.id;
      if(!chargeId)return new Response(null,{status:400});
      const {stripe}=await ordinaryRuntime();
      const charge=await stripe.charges.retrieve(chargeId,{}, {stripeAccount});
      if(charge.id!==chargeId||charge.livemode!==local.livemode)return new Response(null,{status:400});
      const intentId=typeof charge.payment_intent==='string'?charge.payment_intent:charge.payment_intent?.id;
      if(!intentId)return new Response(null,{status:204});
      const intent=await stripe.paymentIntents.retrieve(intentId,{}, {stripeAccount});
      if(intent.metadata.soldkicks_flow!==ordinaryDirectFlow)return new Response(null,{status:204});
      const orderId=z.uuid().parse(intent.metadata.soldkicks_order_id);
      if(intent.metadata.soldkicks_destination!==stripeAccount)return new Response(null,{status:400});
      const reason=event.type==='charge.refunded'?'refund-review':'dispute-review';
      // Mark the order for review. Never initiate a transfer, reversal, or debit.
      const update=await db.from('ordinary_buy_now_orders').update({hold_reason:reason})
        .eq('id',orderId).eq('livemode',local.livemode).eq('destination',stripeAccount).eq('charge_id',chargeId).select('id').maybeSingle();
      return new Response(null,{status:update.error||!update.data?503:204});
    }
    return new Response(null,{status:204});
  }catch(error){return new Response(null,{status:error instanceof RequestError?error.status:503});}
}
