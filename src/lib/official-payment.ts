import 'server-only';
import type Stripe from 'stripe';
import {admin} from './server';

export async function officialPayment(billing:Stripe,paymentIntent:string) {
  const intent=await billing.paymentIntents.retrieve(paymentIntent,{expand:['latest_charge.balance_transaction']});
  const orderId=intent.metadata.official_order_id;
  if(!orderId) return null;
  if(intent.transfer_data || intent.application_fee_amount || intent.currency!=='usd') throw new Error('Invalid official payment');
  const charge=typeof intent.latest_charge==='object'?intent.latest_charge:null;
  if(intent.metadata.official_shipping_digest&&intent.status==='succeeded'&&charge?.payment_method_details?.type!=='card')
    throw new Error('Official first sale requires card settlement');
  const balance=typeof charge?.balance_transaction==='object'?charge.balance_transaction:null;
  let refunded=0;
  if(charge){
    for await(const refund of billing.refunds.list({charge:charge.id,limit:100})){
      if(refund.status==='succeeded') refunded+=refund.amount;
    }
  }
  return {orderId,intent,refunded,fee:balance?.currency==='usd'?balance.fee:null};
}

export async function syncOfficialPayment(payment:NonNullable<Awaited<ReturnType<typeof officialPayment>>>) {
  const {error}=await admin().rpc('record_official_payment',{
    p_order:payment.orderId,p_intent:payment.intent.id,p_processing_fee:payment.fee,p_refunded:payment.refunded,
  });
  if(error) throw error;
}
