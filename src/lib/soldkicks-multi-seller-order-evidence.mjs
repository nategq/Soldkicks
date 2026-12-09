// Dormant: no route, refund creation, notifications, order writes or configuration.
import {productionConnectPlatform as platform} from './soldkicks-auction-worker-http.mjs';

const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x);
const stripeId=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9]{4,120}$').test(x);
const ref=x=>typeof x==='string'?x:x?.id;
const unavailable=()=>({state:'unavailable'});
const review=()=>({state:'manual_review'});
const bindingFields=['orderId','roundId','claimKey','buyerId','sellerId','sellerAccount','intentId','customerId','paymentMethodId','amountCents','feeCents','paymentLivemode'];
const role=(b,actor)=>b.buyerId===actor?'buyer':b.sellerId===actor?'seller':null;
const exact=(b,id,actor)=>b?.orderId===id&&uuid(b.roundId)&&uuid(b.claimKey)&&uuid(b.buyerId)&&uuid(b.sellerId)&&
 b.buyerId!==b.sellerId&&Boolean(role(b,actor))&&b.paymentLivemode===true&&stripeId(b.sellerAccount,'acct')&&
 b.sellerAccount!==platform&&stripeId(b.intentId,'pi')&&stripeId(b.customerId,'cus')&&stripeId(b.paymentMethodId,'pm')&&Number.isSafeInteger(b.amountCents)&&
 b.amountCents>=500&&b.amountCents<=1_000_000&&b.feeCents===Math.floor((b.amountCents*7+50)/100);

export function buildMultiSellerOrderEvidence({rpc,readStripe}={}){
 if(typeof rpc!=='function'||typeof readStripe?.accounts?.retrieve!=='function'||
  typeof readStripe?.paymentIntents?.retrieve!=='function'||typeof readStripe?.refunds?.list!=='function')
  throw Error('Missing private order reconciliation ports');
 return async ({orderId,viewer,receiptFor}={})=>{
  if(!uuid(orderId)||!uuid(viewer?.id)||viewer.emailVerified!==true||viewer.isAnonymous!==false)return unavailable();
  const load=()=>rpc('soldkicks_auction_read_multi_seller_order_evidence',{p_order:orderId,p_actor:viewer.id});
  let knownReceipt=false;
  try{
   const b=await load();
   if(!exact(b,orderId,viewer.id))return unavailable();
   knownReceipt=Boolean(receiptFor);
   if(receiptFor&&(role(b,viewer.id)!=='buyer'||receiptFor.intentId!==b.intentId||
      receiptFor.amountCents!==b.amountCents))return review();
   if((await readStripe.accounts.retrieve(null))?.id!==platform)return review();
   const scope={stripeAccount:b.sellerAccount};
   const intent=await readStripe.paymentIntents.retrieve(b.intentId,{expand:['latest_charge']},scope);
   const charge=intent?.latest_charge;
   if(intent?.object!=='payment_intent'||intent.id!==b.intentId||intent.livemode!==true||
    intent.status!=='succeeded'||intent.currency!=='usd'||intent.amount!==b.amountCents||intent.amount_received!==b.amountCents||
    intent.application_fee_amount!==b.feeCents||intent.capture_method!=='automatic'||ref(intent.customer)!==b.customerId||
    ref(intent.payment_method)!==b.paymentMethodId||intent.payment_method_types?.join(',')!=='card'||
    intent.transfer_data!=null||intent.transfer_group!=null||intent.on_behalf_of!=null||
    intent.metadata?.soldkicks_auction_round!==b.roundId||intent.metadata?.soldkicks_auction_claim!==b.claimKey||
    intent.metadata?.sk_auction_verification!=null||
    charge?.object!=='charge'||!stripeId(charge.id,'ch')||ref(charge.payment_intent)!==b.intentId||
    charge.livemode!==true||charge.status!=='succeeded'||charge.currency!=='usd'||charge.paid!==true||
    charge.captured!==true||charge.disputed!==false||charge.amount!==b.amountCents||charge.amount_captured!==b.amountCents)return review();

   // Ask even if Stripe reports refunded=0: a pending refund must not project as cleanly paid.
   const refunds=await readStripe.refunds.list({charge:charge.id,limit:2},scope);
   if(refunds?.has_more!==false||!Array.isArray(refunds.data))return review();
   let state;
   if(refunds.data.length===0&&charge.refunded===false&&charge.amount_refunded===0)state='captured';
   else if(refunds.data.length===1&&charge.refunded===true&&charge.amount_refunded===b.amountCents){
    const [refund]=refunds.data;
    if(refund?.object!=='refund'||!stripeId(refund.id,'re')||refund.status!=='succeeded'||refund.currency!=='usd'||
      refund.amount!==b.amountCents||ref(refund.charge)!==charge.id||ref(refund.payment_intent)!==b.intentId)return review();
    state='refunded';
   }else return review();

   const current=await load();
   if(!exact(current,orderId,viewer.id)||!bindingFields.every(field=>current[field]===b[field]))return knownReceipt?review():unavailable();
   if(receiptFor){
    // The private buyer receipt redirect is not part of the public evidence projection.
    if(typeof charge.receipt_url!=='string')return review();
    const url=new URL(charge.receipt_url);
    if(url.origin!=='https://pay.stripe.com'||url.username||url.password||url.hash||
      !url.pathname.startsWith('/receipts/payment/'))return review();
    return {state,location:url.href};
   }
   // No provider IDs, seller/customer contact details, shipping, or opposite actor IDs.
   return {state,orderId,role:role(b,viewer.id),amountCents:b.amountCents,currency:'usd'};
  }catch{return knownReceipt?review():unavailable();}
 };
}
