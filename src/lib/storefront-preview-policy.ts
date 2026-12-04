type Env=Record<string,string|undefined>;

export const storefrontPreviewTerms='storefront-preview-auto-v1';
export const storefrontPreviewPurpose='soldkicks_storefront_preview_bid';

export const storefrontSettlementEnabled=(env:Env)=>
  env.STRIPE_MODE==='test'&&env.STOREFRONT_SETTLEMENT_PREVIEW_ENABLED==='true'
  &&Boolean(env.STRIPE_SECRET_KEY?.trim().startsWith('sk_test_'));

export function stripeHostedTestCheckoutUrl(value:unknown):string|null{
  if(typeof value!=='string')return null;
  try{
    const url=new URL(value);
    return url.origin==='https://checkout.stripe.com'&&url.username===''&&url.password===''
      &&/^\/c\/pay\/cs_test_[A-Za-z0-9_]+$/.test(url.pathname)?url.href:null;
  }catch{return null;}
}

export function storefrontCheckoutMetadata(user:string,listing:string,amount:number){
  return {
    purpose:storefrontPreviewPurpose,buyer_id:user,listing_id:listing,terms:storefrontPreviewTerms,
    soldkicks_storefront_listing_id:listing,soldkicks_storefront_buyer_id:user,
    soldkicks_storefront_terms:storefrontPreviewTerms,amount_cents:String(amount),
  };
}
