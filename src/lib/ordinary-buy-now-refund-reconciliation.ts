import type Stripe from 'stripe';
import {ordinaryBuyNowCapRehearsal} from './ordinary-buy-now-cap-rehearsal';

type BoundOrder=Readonly<{
  id:string;accountId:string;chargeId:string;intentId:string;totalCents:number;
  livemode:boolean;state:string;holdReason:string|null;
}>;
type StripeReader=Pick<Stripe,'charges'|'refunds'>;
type ReconcileRecord=Readonly<{orderId:string;accountId:string;chargeId:string;totalCents:number;eventId:string;disputed:false}>;
const idOf=(v:string|{id:string}|null)=>typeof v==='string'?v:v?.id;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const chargeId=/^ch_[A-Za-z0-9]+$/;
const intentId=/^pi_[A-Za-z0-9]+$/;
const accountId=/^acct_[A-Za-z0-9]+$/;
const eventId=/^evt_[A-Za-z0-9]+$/;
const refundId=/^re_[A-Za-z0-9]+$/;

// Provider-disconnected Sandbox adapter. Call only after the ordinary handler
// has verified the raw Stripe signature and loaded the exact bound order.
// The future reconciliation writer must recheck order/account/hold under
// the DB lock. Neither checkout nor a buyer gets access to that writer.
export async function reconcileOrdinarySandboxFullRefund(
  env:NodeJS.ProcessEnv,verifiedEvent:Stripe.Event,order:BoundOrder,stripe:StripeReader,
  recordFullRefund:(proof:ReconcileRecord)=>Promise<boolean>,
){
  if(!ordinaryBuyNowCapRehearsal(env))return 'not_applicable' as const;
  return reconcileOrdinaryVerifiedFullRefund(verifiedEvent,order,stripe,recordFullRefund,false);
}

// Only signed ordinary webhook code supplies the deployment's Stripe mode.
export async function reconcileOrdinaryVerifiedFullRefund(
  verifiedEvent:Stripe.Event,order:BoundOrder,stripe:StripeReader,
  recordFullRefund:(proof:ReconcileRecord)=>Promise<boolean>,livemode:boolean,
){
  if(verifiedEvent.type!=='charge.refunded'||verifiedEvent.livemode!==livemode||
    order.livemode!==livemode||!['paid','blocked'].includes(order.state)||order.holdReason!=='refund-review'||
    !uuid.test(order.id)||!accountId.test(order.accountId)||!chargeId.test(order.chargeId)||!intentId.test(order.intentId)||
    !eventId.test(verifiedEvent.id)||verifiedEvent.account!==order.accountId||
    verifiedEvent.data.object.id!==order.chargeId||!Number.isSafeInteger(order.totalCents)||
    order.totalCents<500||order.totalCents>25_000)return 'not_applicable' as const;
  const options={stripeAccount:order.accountId};
  const charge=await stripe.charges.retrieve(order.chargeId,{},options);
  if(charge.id!==order.chargeId||idOf(charge.payment_intent)!==order.intentId||charge.livemode!==livemode||
    charge.currency!=='usd'||charge.amount!==order.totalCents||charge.amount_captured!==order.totalCents||
    charge.amount_refunded!==order.totalCents||charge.refunded!==true||charge.disputed!==false||
    charge.paid!==true||charge.captured!==true||charge.status!=='succeeded'||
    charge.transfer_data||charge.transfer||charge.on_behalf_of)return 'review_required' as const;
  const refunds=await stripe.refunds.list({charge:order.chargeId,limit:25},options);
  if(refunds.has_more||refunds.data.length===0||refunds.data.length>25)return 'review_required' as const;
  const seen=new Set();
  let succeeded=0;
  for(const refund of refunds.data){
    if(!refundId.test(refund.id)||seen.has(refund.id)||refund.currency!=='usd'||
      idOf(refund.charge)!==order.chargeId||idOf(refund.payment_intent)!==order.intentId||
      !Number.isSafeInteger(refund.amount)||refund.amount<=0||refund.amount>order.totalCents)return 'review_required' as const;
    seen.add(refund.id);
    if(refund.status==='succeeded')succeeded+=refund.amount;
    else if(refund.status!=='failed'&&refund.status!=='canceled')return 'review_required' as const;
  }
  if(succeeded!==order.totalCents)return 'review_required' as const;
  const recorded=await recordFullRefund({orderId:order.id,accountId:order.accountId,chargeId:order.chargeId,
    totalCents:order.totalCents,eventId:verifiedEvent.id,disputed:false});
  return recorded===true?'recorded':'review_required';
}
