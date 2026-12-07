const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const paid=new Set(['paid','awaiting_shipment','shipped','delivered']);

/** @param {unknown} id */
export function buyerReceiptPath(id){
  return typeof id==='string'&&uuid.test(id)?'/orders/'+id+'/receipt?format=pdf':null;
}

/** Recorded live payment evidence; the PDF download independently checks buyer ownership and the paid order snapshot. */
export function hasLiveBuyerReceipt(order){
  if(!order||!buyerReceiptPath(order.id)||!paid.has(order.status)||order.official_variant_sandbox===true||
    order.payment_livemode!==true||!Number.isSafeInteger(order.amount_cents)||order.amount_cents<=0)return false;
  return /^cs_live_[A-Za-z0-9_]+$/.test(order.stripe_session_id??'')||
    (order.stripe_session_id==null&&/^pi_[A-Za-z0-9_]+$/.test(order.stripe_payment_intent_id??''));
}

export function recordedSellerBreakdown(order,report){
  if(!hasLiveBuyerReceipt(order)||order.is_official!==false||order.buyer_id===order.seller_id||
    !Number.isSafeInteger(order.fee_cents)||order.fee_cents<0||order.fee_cents>order.amount_cents)return null;
  const buyerSpend=report?.buyer_spend_cents;
  return {grossCents:order.amount_cents,originalFeeCents:order.fee_cents,
    recordedRefundCents:report?.id===order.id&&report?.amount_cents===order.amount_cents&&
      Number.isSafeInteger(buyerSpend)&&buyerSpend>=0&&buyerSpend<order.amount_cents
      ?order.amount_cents-buyerSpend:null};
}

// Deploy and verify before this UTC boundary. Previously created jobs must
// keep the original Resend body under their existing idempotency keys.
const receiptMailCutover=Date.parse('2026-12-07T03:00:00Z');
export function buyerReceiptNoticeLink(order,jobCreatedAt){
  if(!hasLiveBuyerReceipt(order)||typeof jobCreatedAt!=='string'||!(Date.parse(jobCreatedAt)>=receiptMailCutover))return {};
  const href=buyerReceiptPath(order.id);
  return href?{secondaryHref:href,secondaryCta:'Download proof of purchase'}:{};
}
