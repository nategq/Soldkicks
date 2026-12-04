export const liveBidConsentVersion='live-winner-payment-v1';
export const liveBidSetupRequired='Save your card and shipping details before bidding live';

export type LivePaymentState='processing'|'paid'|'declined'|'needs_action'|'restarted';
export function intentLiveState(intent:{status:string;last_payment_error?:{code?:string|null;decline_code?:string|null}|null}):LivePaymentState {
  if(intent.status==='succeeded')return 'paid';
  if(intent.status==='requires_action'||intent.last_payment_error?.code==='authentication_required'||
    intent.last_payment_error?.decline_code==='authentication_required')return 'needs_action';
  if(intent.status==='canceled'||intent.status==='requires_payment_method'&&intent.last_payment_error)return 'declined';
  return 'processing';
}
