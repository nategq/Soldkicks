export const SOLDKICKS_MARKETPLACE_FEE_BPS = 700;
export const STANDARD_US_CARD_ESTIMATE_BPS = 290;
export const STANDARD_US_CARD_ESTIMATE_FIXED_CENTS = 30;

export function quoteSellerFees(grossCents: number, official = false) {
  if (!Number.isSafeInteger(grossCents) || grossCents < 0 || grossCents > 99_999_999) {
    throw new Error('Invalid gross amount');
  }
  const roundBps = (bps: number) => Math.floor((grossCents * bps + 5_000) / 10_000);
  return {
    platformFeeCents: official ? 0 : roundBps(SOLDKICKS_MARKETPLACE_FEE_BPS),
    estimatedProcessingCents: grossCents === 0 ? 0
      : roundBps(STANDARD_US_CARD_ESTIMATE_BPS) + STANDARD_US_CARD_ESTIMATE_FIXED_CENTS,
  };
}

// Transparent per-sale earnings view for sellers. Commission is the recorded
// marketplace fee when live evidence exists, otherwise the approved 7% quote.
// Processing is always labelled an estimate: the actual Stripe processing fee
// is only known from Stripe balance transactions, which SoldKicks does not
// read here. Net proceeds are therefore an estimate, never a payout promise.
export function sellerEarningsBreakdown({grossCents,recordedFeeCents=null,recordedRefundCents=null,official=false}:{
  grossCents:number;recordedFeeCents?:number|null;recordedRefundCents?:number|null;official?:boolean;
}) {
  const quote=quoteSellerFees(grossCents,official);
  const commissionCents=recordedFeeCents??quote.platformFeeCents;
  if(!Number.isSafeInteger(commissionCents)||commissionCents<0||commissionCents>grossCents){
    throw new Error('Invalid commission amount');
  }
  if(recordedRefundCents!==null&&(!Number.isSafeInteger(recordedRefundCents)||
    recordedRefundCents<0||recordedRefundCents>grossCents)){
    throw new Error('Invalid refund amount');
  }
  const estimatedNetProceedsCents=Math.max(0,
    grossCents-commissionCents-quote.estimatedProcessingCents-(recordedRefundCents??0));
  return {
    saleCents:grossCents,
    commissionCents,
    commissionRecorded:recordedFeeCents!==null,
    commissionBps:official?0:SOLDKICKS_MARKETPLACE_FEE_BPS,
    estimatedProcessingCents:quote.estimatedProcessingCents,
    recordedRefundCents,
    estimatedNetProceedsCents,
  };
}

// Payment success and payout availability are different states. A paid order
// means the buyer payment succeeded; the seller payout becomes available on
// Stripe's schedule after delivery/settlement, which SoldKicks does not
// control or guarantee here.
export function sellerPayoutStatus(orderStatus:string){
  switch(orderStatus){
    case 'paid':
    case 'awaiting_shipment':
      return {payment:'Payment successful',payout:'Payout pending — available after shipment and Stripe settlement'};
    case 'shipped':
      return {payment:'Payment successful',payout:'Payout pending — available after delivery and Stripe settlement'};
    case 'delivered':
      return {payment:'Payment successful',payout:'Payout availability follows your Stripe payout schedule'};
    case 'pending':
      return {payment:'Payment pending',payout:'No payout until the buyer payment succeeds'};
    case 'expired':
      return {payment:'Payment canceled',payout:'No payout — checkout expired'};
    default:
      return {payment:'Payment status unavailable',payout:'Payout status unavailable'};
  }
}
