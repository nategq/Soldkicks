export const liveBidConsentVersion='live-winner-payment-setup-only-v3';
export const liveBidSetupRequired='Save your card and shipping details before bidding live';

export type LivePaymentState='processing'|'paid'|'declined'|'needs_action'|'canceled'|'restarted';
export function intentLiveState(intent:{status:string;last_payment_error?:{code?:string|null;decline_code?:string|null}|null}):LivePaymentState {
  if(intent.status==='succeeded')return 'paid';
  if(intent.status==='requires_action'||intent.last_payment_error?.code==='authentication_required'||
    intent.last_payment_error?.decline_code==='authentication_required')return 'needs_action';
  if(intent.status==='canceled')return 'canceled';
  if(intent.status==='requires_payment_method'&&intent.last_payment_error)return 'declined';
  return 'processing';
}

export function bidAuthorizationError(error:{code?:string|null;decline_code?:string|null}){
  if(error.decline_code==='insufficient_funds'||error.code==='insufficient_funds')
    return 'Insufficient funds. Your bid was not placed.';
  if(['authentication_required','requires_action'].includes(error.code??'')||error.decline_code==='authentication_required')
    return 'Your bank requires verification. Your bid was not placed. Try another saved card.';
  return 'Your card did not approve the bid amount. No bid was placed.';
}

// Stripe's default is one final capture. Ordinary card intents reject an explicit
// final_capture parameter unless the account/intent supports multicapture.
export function winningCaptureParams(orderId:string,amountCents:number){
  return {amount_to_capture:amountCents,metadata:{soldkicks_auto_order_id:orderId}};
}

export const liveBidHoldNotice='Free bidding—no authorization hold. Save a card and shipping details to bid; only the winning bidder is charged.';
