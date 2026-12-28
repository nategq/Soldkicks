// Direct Charges (owner decision 2026-12-26): independent-seller charges are
// created on the seller's connected account (Stripe-Account header) with a
// 7% application fee. No transfer_data/destination charge anywhere in this
// lane, so refunds/disputes/negative balances debit the seller's balance,
// not the sole-proprietor platform. Official SoldKicks orders remain plain
// platform charges with no commission.
export function checkoutPaymentData(order:{id:string;is_official:boolean;fee_cents:number;stripe_account_id:string}) {
  if(order.is_official){
    if(order.fee_cents!==0 || order.stripe_account_id) throw new Error('Invalid official payment route');
    return {metadata:{official_order_id:order.id}};
  }
  if(!order.stripe_account_id) throw new Error('Missing connected seller account');
  return {application_fee_amount:order.fee_cents};
}

// Stripe-Account header value for independent-seller (direct) calls;
// undefined for official platform charges.
export function checkoutStripeAccount(order:{is_official:boolean;stripe_account_id:string}):string|undefined {
  return order.is_official?undefined:order.stripe_account_id||undefined;
}

export function refundPaymentData(official:boolean) {
  // Direct charge: refund is created on the seller's account and the 7%
  // application fee is refunded to the seller; there is no transfer to
  // reverse. Official platform charge: plain refund.
  return official?{}:{refund_application_fee:true};
}

// Read/write an object that may live on the seller's connected account
// (direct charge) or, for legacy destination-charge/official orders, on
// the platform. Try the seller context first; only a resource_missing
// there falls back to the platform context. Returns the options that
// succeeded so a follow-up write (e.g. expiring a Checkout session)
// stays in the same context the object was found in.
export async function directFirst<T>(
  stripeAccount:string|undefined,
  fn:(options:{stripeAccount:string}|undefined)=>Promise<T>,
):Promise<{value:T;options:{stripeAccount:string}|undefined}> {
  if(!stripeAccount) return {value:await fn(undefined),options:undefined};
  const options={stripeAccount};
  try { return {value:await fn(options),options}; }
  catch(error){
    if((error as {code?:string})?.code!=='resource_missing') throw error;
    return {value:await fn(undefined),options:undefined};
  }
}
