import {stripeApiKey} from './stripe-environment';

export const storefrontPreviewTerms='storefront-preview-auto-v1';
export const storefrontPreviewPurpose='soldkicks_storefront_preview_bid';
export const storefrontRecoveryPurpose='soldkicks_storefront_preview_recovery';
export const storefrontRecoveryWindowMs=24*60*60*1000;
export const storefrontCheckoutMinRemainingMs=31*60*1000;

export const storefrontSetupMetadata=(buyerId:string,listingId:string)=>({
  purpose:storefrontPreviewPurpose,
  soldkicks_storefront_buyer_id:buyerId,
  soldkicks_storefront_listing_id:listingId,
  soldkicks_storefront_terms:storefrontPreviewTerms,
  terms:storefrontPreviewTerms,
});

export function storefrontPreviewKey(env:Record<string,string|undefined>){
  if(env.STOREFRONT_SETTLEMENT_PREVIEW_ENABLED!=='true'||env.STRIPE_MODE!=='test')return null;
  try{return stripeApiKey(env,false);}catch{return null;}
}

export const storefrontIntentMetadata=(attemptId:string,listingId:string)=>({
  soldkicks_storefront_attempt:attemptId,
  soldkicks_storefront_listing_id:listingId,
});

export function storefrontPaymentPhase(status:string,paidAmount:number,expectedAmount:number){
  if(status==='succeeded')return paidAmount===expectedAmount?'paid':'unsafe';
  if(status==='canceled')return paidAmount===0?'canceled':'unsafe';
  if(status==='requires_payment_method'||status==='requires_action')return 'failed';
  if(status==='requires_confirmation')return 'confirm';
  return 'wait';
}
