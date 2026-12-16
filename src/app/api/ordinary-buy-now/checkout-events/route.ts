import {reconcileOrdinaryVerifiedFullRefund} from '@/lib/ordinary-buy-now-refund-reconciliation';
import {ordinaryBuyNowCapRehearsal} from '@/lib/ordinary-buy-now-cap-rehearsal';
import {ordinaryFinancialReviewAlreadyHeld,ordinaryFinancialReviewUpdate} from '@/lib/ordinary-financial-review';
import type Stripe from 'stripe';
import {z} from 'zod';
import {admin,RequestError} from '@/lib/server';
import {assertOrdinaryWebhookVerificationIsPreLaunch,ordinaryWebhookConfig,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {assertOrdinaryPaidSession,assertOrdinaryDirectIntent,ordinaryDirectFlow} from '@/lib/ordinary-buy-now-payments';
import {ordinaryBetaShipTo,sameOrdinaryShipTo} from '@/lib/ordinary-beta-shipping';
import {ordinaryAccountId} from '@/lib/ordinary-buy-now-onboarding';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';

export async function POST(request:Request) {
  try{
    const local=ordinaryWebhookConfig();
    if(new URL(request.url).origin!==local.origin)return new Response(null,{status:404});
    const secret=local.secrets.checkout;
    const signature=request.headers.get('stripe-signature');
    const bytes=await readLimitedCarrierBody(request,256*1024);
    if(!bytes||!signature)return new Response(null,{status:400});
    let event:Stripe.Event;
    try{event=local.stripe.webhooks.constructEvent(bytes,signature,secret);}
    catch{return new Response(null,{status:400});}
    if(event.livemode!==local.livemode||!event.account||!ordinaryAccountId.test(event.account)||event.account===local.platformId)
      return new Response(null,{status:400});
    if(local.verifyOnly){
      if(!['checkout.session.completed','checkout.session.expired','charge.refunded','charge.dispute.created'].includes(event.type))
        return new Response(null,{status:204});
      await assertOrdinaryWebhookVerificationIsPreLaunch();
      return new Response(null,{status:202});
    }
    const stripeAccount=event.account;
    const db=admin();
    const capRehearsal=ordinaryBuyNowCapRehearsal();
    const capOrderAttested=async(orderId:string)=>{
      if(!local.livemode&&!capRehearsal)return true;
      const procedure=local.livemode?'ordinary_buy_now_live_beta_attested':'ordinary_buy_now_cap_rehearsal_order_attested';
      const {data,error}=await db.rpc(procedure,{p_order:orderId});
      if(error)throw new RequestError('Sandbox settlement evidence unavailable.',503);
      return data===true;
    };
    if(event.type==='checkout.session.completed'||event.type==='checkout.session.expired'){
      const expected=event.data.object;
      if(expected.metadata?.soldkicks_flow!==ordinaryDirectFlow)return new Response(null,{status:204});
      const orderId=z.uuid().parse(expected.metadata.soldkicks_order_id);
      const {data:o,error}=await db.from('ordinary_buy_now_orders').select('id,state,session_id,seller_id,destination,total_cents,livemode,beta_ship_to')
        .eq('id',orderId).eq('livemode',local.livemode).maybeSingle();
      // If Checkout delivered before its local binding, Stripe must retry.
      if(error||!o||o.session_id!==expected.id)return new Response(null,{status:503});
      if(o.destination!==stripeAccount)return new Response(null,{status:400});
      if(!await capOrderAttested(orderId))return new Response(null,{status:409});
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
      const pinned=ordinaryBetaShipTo.safeParse(o.beta_ship_to);
      let shipTo:unknown;
      if(pinned.success){
        const observed=intent.shipping;
        if(!observed||session.shipping_address_collection||
          !sameOrdinaryShipTo({name:observed.name,address:observed.address},pinned.data))
          return new Response(null,{status:409});
        shipTo=pinned.data;
      }else{
        // Old bookings cannot settle a new live sale without a prepayment pin.
        if(o.beta_ship_to!==null||o.livemode||capRehearsal)return new Response(null,{status:409});
        const legacy=session as typeof session & {shipping_details?:Stripe.Checkout.Session.CollectedInformation.ShippingDetails};
        const shipping=session.collected_information?.shipping_details??legacy.shipping_details;
        if(!shipping?.address||shipping.address.country!=='US')return new Response(null,{status:409});
        shipTo={name:shipping.name,address:shipping.address};
      }
      const result=await db.rpc('settle_ordinary_buy_now',{
        p_order:o.id,p_session:o.session_id,p_intent:intentId,p_charge:chargeId,
        p_shipping:shipTo,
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
      if(intent.id!==intentId||intent.livemode!==local.livemode)return new Response(null,{status:400});
      if(!await capOrderAttested(orderId))return new Response(null,{status:409});
      const {reason,filter}=ordinaryFinancialReviewUpdate(event.type);
      // Atomic predicate protects the stronger review if Stripe delivers
      // events out of order. This is a review flag, not a payout or refund.
      const update=await db.from('ordinary_buy_now_orders').update({hold_reason:reason})
        .eq('id',orderId).eq('livemode',local.livemode).eq('destination',stripeAccount)
        .eq('charge_id',chargeId).eq('intent_id',intentId).or(filter).select('id').maybeSingle();
      if(update.error)return new Response(null,{status:503});
      if(update.data&&(!local.livemode||event.type!=='charge.refunded'))return new Response(null,{status:204});
      const seen=await db.from('ordinary_buy_now_orders').select('hold_reason,state,total_cents')
        .eq('id',orderId).eq('livemode',local.livemode).eq('destination',stripeAccount)
        .eq('charge_id',chargeId).eq('intent_id',intentId).maybeSingle();
      if(seen.error||!seen.data||!ordinaryFinancialReviewAlreadyHeld(reason,seen.data.hold_reason))return new Response(null,{status:503});
      if(local.livemode&&event.type==='charge.refunded'&&seen.data.hold_reason==='refund-review'&&charge.refunded===true){
        const reconciliation=await reconcileOrdinaryVerifiedFullRefund(event,{
          id:orderId,accountId:stripeAccount,chargeId,intentId,totalCents:seen.data.total_cents,
          livemode:true,state:seen.data.state,holdReason:seen.data.hold_reason,
        },stripe,async proof=>{
          const result=await db.rpc('ordinary_buy_now_live_beta_full_refund',{
            p_order:proof.orderId,p_account:proof.accountId,p_charge:proof.chargeId,
            p_amount:proof.totalCents,p_event:proof.eventId,p_disputed:proof.disputed,
          });
          if(result.error)throw new RequestError('Refund evidence unavailable.',503);
          return result.data===true;
        },true);
        // Keep the provider delivery retryable while exact refund proof is unavailable.
        if(reconciliation==='review_required')return new Response(null,{status:503});
      }
      return new Response(null,{status:204});
    }
    return new Response(null,{status:204});
  }catch(error){return new Response(null,{status:error instanceof RequestError?error.status:503});}
}
