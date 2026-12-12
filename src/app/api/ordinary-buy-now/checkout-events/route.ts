import type Stripe from 'stripe';
import {z} from 'zod';
import {admin,RequestError} from '@/lib/server';
import {ordinaryConfig,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {assertOrdinaryPaidSession} from '@/lib/ordinary-buy-now-payments';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';

export async function POST(request:Request) {
  try{
    const local=ordinaryConfig();
    const secret=process.env.ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET;
    const signature=request.headers.get('stripe-signature');
    if(!secret?.startsWith('whsec_')||secret===process.env.ORDINARY_BUY_NOW_CONNECT_WEBHOOK_SECRET)
      return new Response(null,{status:503});
    const bytes=await readLimitedCarrierBody(request,256*1024);
    if(!bytes||!signature)return new Response(null,{status:400});
    let event:Stripe.Event;
    try{event=local.stripe.webhooks.constructEvent(bytes,signature,secret);}
    catch{return new Response(null,{status:400});}
    if(event.livemode!==local.livemode||event.account)return new Response(null,{status:400});
    const db=admin();
    if(event.type==='checkout.session.completed'||event.type==='checkout.session.expired'){
      const expected=event.data.object;
      if(expected.metadata?.soldkicks_flow!=='ordinary-buy-now-separate-v1')return new Response(null,{status:204});
      const orderId=z.uuid().parse(expected.metadata.soldkicks_order_id);
      const {data:o,error}=await db.from('ordinary_buy_now_orders').select('id,state,session_id,seller_id,destination,total_cents,livemode')
        .eq('id',orderId).eq('livemode',local.livemode).maybeSingle();
      // If Checkout delivered before its local binding, Stripe must retry.
      if(error||!o||o.session_id!==expected.id)return new Response(null,{status:503});
      const {stripe}=await ordinaryRuntime();
      const session=await stripe.checkout.sessions.retrieve(o.session_id);
      if(event.type==='checkout.session.expired'){
        if(session.id!==o.session_id||session.livemode!==o.livemode||session.status!=='expired'||session.payment_status!=='unpaid')
          return new Response(null,{status:409});
        const result=await db.rpc('void_ordinary_buy_now',{p_order:o.id,p_session:o.session_id});
        return new Response(null,{status:result.error?503:204});
      }
      const intentId=assertOrdinaryPaidSession({id:o.id,sellerId:o.seller_id,destination:o.destination,totalCents:o.total_cents,
        merchandiseCents:o.total_cents,livemode:o.livemode},o.session_id,event,session);
      const intent=await stripe.paymentIntents.retrieve(intentId);
      const chargeId=typeof intent.latest_charge==='string'?intent.latest_charge:intent.latest_charge?.id;
      const group='sk_ord_'+o.id;
      if(intent.id!==intentId||intent.livemode!==o.livemode||intent.status!=='succeeded'||!chargeId||
        intent.amount_received!==o.total_cents||intent.currency!=='usd'||intent.transfer_group!==group||
        intent.transfer_data||intent.application_fee_amount||intent.on_behalf_of||
        intent.metadata.soldkicks_order_id!==o.id||intent.metadata.soldkicks_destination!==o.destination)
        return new Response(null,{status:409});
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
      const charge=await stripe.charges.retrieve(chargeId);
      if(charge.id!==chargeId||charge.livemode!==local.livemode)return new Response(null,{status:400});
      if(!charge.transfer_group?.startsWith('sk_ord_'))return new Response(null,{status:204});
      const orderId=z.uuid().parse(charge.transfer_group.slice('sk_ord_'.length));
      const reason=event.type==='charge.refunded'?'refund-review':'dispute-review';
      // Preserve a completed transfer ID. Do not silently debit a seller or
      // acknowledge unknown writes; the release path rechecks Stripe itself.
      const update=await db.from('ordinary_buy_now_orders').update({hold_reason:reason})
        .eq('id',orderId).eq('livemode',local.livemode).eq('charge_id',chargeId).select('id').maybeSingle();
      return new Response(null,{status:update.error||!update.data?503:204});
    }
    return new Response(null,{status:204});
  }catch(error){return new Response(null,{status:error instanceof RequestError?error.status:503});}
}
