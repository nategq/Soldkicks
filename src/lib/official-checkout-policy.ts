import {officialFirstSaleConfigured} from './official-first-sale.mjs';
type Env=Record<string,string|undefined>;

export function officialLiveCheckoutEnabled(env:Env){
  return env.VERCEL_ENV==='production' && env.STRIPE_MODE==='test' &&
    env.OFFICIAL_LIVE_CHECKOUT_ENABLED==='true' && officialFirstSaleConfigured(env);
}

export function checkoutRoute(env:Env,item:{is_official:boolean;listing_type:string}|null,roomId?:string){
  if(!item)return 'unavailable';
  if(item.is_official){
    if(roomId||item.listing_type!=='buy_now')return 'unavailable';
    if(officialLiveCheckoutEnabled(env))return 'official-live';
    if(env.VERCEL_ENV==='production'||env.OFFICIAL_CHECKOUT_ENABLED!=='true'||env.STRIPE_MODE==='live')return 'preview';
  }else if(env.VERCEL_ENV==='production'||env.STRIPE_MODE==='live'){
    // The legacy destination-charge path cannot enforce a carrier-based hold.
    // A global mode change must never open this route for independent sellers.
    return 'preview';
  }
  return 'configured';
}

export function orderStripeMode(order:{payment_livemode:boolean|null;stripe_session_id:string|null}){
  const inferred=order.stripe_session_id?.startsWith('cs_live_') ? true :
    order.stripe_session_id?.startsWith('cs_test_') ? false : null;
  if(order.stripe_session_id&&inferred===null)throw new Error('Unexpected Checkout session prefix');
  if(order.payment_livemode!==null && inferred!==null && order.payment_livemode!==inferred)
    throw new Error('Order and Checkout mode mismatch');
  const mode=order.payment_livemode??inferred;
  if(mode===null)throw new Error('Order payment mode is unavailable');
  return mode;
}

export function matchesOfficialLiveOrder(order:{
  is_official:boolean;payment_livemode:boolean|null;fee_cents:number;stripe_account_id:string|null;
}){
  return order.is_official && order.payment_livemode===true && order.fee_cents===0 && !order.stripe_account_id;
}
