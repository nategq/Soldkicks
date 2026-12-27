'use server';
import {paidOrderStatuses} from '@/lib/orders';
import {redirect,notFound} from 'next/navigation';
import {revalidatePath} from 'next/cache';
import {z} from 'zod';
import {admin,db,stripeForMode,viewer} from '@/lib/server';
import {refundPaymentData} from '@/lib/checkout-routing';
import {orderStripeMode} from '@/lib/official-checkout-policy';
import {recordRefund} from '@/lib/order-refund';

export async function review(orderId:string,form:FormData) {
  const id=z.uuid().parse(orderId);
  const user=await viewer();
  if (!user) notFound();
  const staff=await (await db()).from('refund_reviewers').select('user_id').eq('user_id',user.id).maybeSingle();
  if (!staff.data) notFound();
  const action=z.enum(['approve','decline','sync']).parse(form.get('decision'));
  const client=admin();
  try {
    if (action!=='sync') {
      const note=z.string().trim().min(1).max(1000).parse(form.get('note'));
      const decision=await client.from('refund_cases').update({
        status:action==='approve'?'Processing':'Declined',reviewed_by:user.id,
        reviewed_at:new Date().toISOString(),decision_note:note,
      }).eq('order_id',id).eq('status','Submitted').select('order_id').maybeSingle();
      if (decision.error) throw decision.error;
      if (!decision.data) throw new Error('Decision already recorded');
    }
    if (action!=='decline') {
      const record=await client.from('refund_cases').select('refund_id,status').eq('order_id',id)
        .in('status',['Processing','Needs attention']).single();
      if (record.error) throw record.error;
      const order=await client.from('orders').select('stripe_session_id,stripe_payment_intent_id,payment_livemode,amount_cents,is_official,stripe_account_id').eq('id',id).in('status',paidOrderStatuses).single();
      if (order.error) throw order.error;
      const livemode=orderStripeMode(order.data);
      const billing=stripeForMode(livemode);
      // Direct charge: independent-seller refunds live on the seller's
      // connected account. Legacy destination-charge orders (preview era)
      // fall back to the platform context when the seller-context lookup
      // finds nothing.
      const sellerOptions=!order.data.is_official&&order.data.stripe_account_id
        ?{stripeAccount:order.data.stripe_account_id}:undefined;
      let legacyDestination=false;
      const retrieveWithFallback=async<T>(fn:(options?:{stripeAccount:string})=>Promise<T>):Promise<T>=>{
        if(!sellerOptions)return fn(undefined);
        try{return await fn(sellerOptions);}
        catch(error){
          if((error as {code?:string})?.code!=='resource_missing')throw error;
          legacyDestination=true;return fn(undefined);
        }
      };
      if (record.data.refund_id) {
        const refund=await retrieveWithFallback(options=>billing.refunds.retrieve(record.data.refund_id!,{},options));
        if(refund.amount!==order.data.amount_cents||refund.metadata?.order_id!==id)
          throw new Error('Refund mismatch');
        await recordRefund(id,refund);
      } else {
        let paymentIntent:string;
        if(order.data.stripe_payment_intent_id){
          const intent=await retrieveWithFallback(options=>billing.paymentIntents.retrieve(order.data.stripe_payment_intent_id!,{},options));
          if(intent.metadata.soldkicks_auto_order_id!==id||intent.amount_received!==order.data.amount_cents||
            intent.livemode!==order.data.payment_livemode||intent.status!=='succeeded')throw new Error('Payment mismatch');
          paymentIntent=intent.id;
        }else{
          if(!order.data.stripe_session_id)throw new Error('Missing Checkout session');
          const session=await retrieveWithFallback(options=>billing.checkout.sessions.retrieve(order.data.stripe_session_id!,{},options));
          if(session.livemode!==livemode||session.mode!=='payment'||session.currency!=='usd'||session.metadata?.order_id!==id||session.amount_total!==order.data.amount_cents||
            session.payment_status!=='paid'||typeof session.payment_intent!=='string')throw new Error('Payment mismatch');
          if(order.data.is_official){
            const intent=await billing.paymentIntents.retrieve(session.payment_intent);
            if(intent.metadata?.official_order_id!==id||intent.transfer_data||intent.application_fee_amount||
               intent.livemode!==livemode||intent.status!=='succeeded'||intent.amount_received!==order.data.amount_cents)
              throw new Error('Official payment mismatch');
          }
          paymentIntent=session.payment_intent;
        }
        const refundOptions=legacyDestination?undefined:sellerOptions;
        const refunds=await billing.refunds.list({payment_intent:paymentIntent,limit:100},refundOptions);
        const prior=refunds.data.find(refund=>refund.metadata?.order_id===id && refund.amount===order.data.amount_cents);
        if (!prior && refunds.data.length) throw new Error('Existing Stripe refund requires reconciliation');
        const refund=prior??await billing.refunds.create({
          payment_intent:paymentIntent,amount:order.data.amount_cents,
          ...(legacyDestination?{reverse_transfer:true,refund_application_fee:true}:refundPaymentData(order.data.is_official)),
          metadata:{order_id:id},
        },{...refundOptions,idempotencyKey:'soldkicks-full-refund-'+id});
        await recordRefund(id,refund);
      }
    }
  } catch(error) {
    console.error('Order refund review failed',id,error instanceof Error?error.name:'unknown');
    redirect('/refund-review?error=review');
  }
  revalidatePath('/refund-review');
  revalidatePath('/orders/'+id);
}
