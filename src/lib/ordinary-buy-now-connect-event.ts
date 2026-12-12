import type Stripe from 'stripe';
import {ordinaryAccountId} from './ordinary-buy-now-onboarding';

type ConnectEvent={kind:'ignore'}|{kind:'seller';accountId:string};

// Deliberately don't trust account data inside an event to set readiness.
// Only the exact connected-account ID is handed to the provider readback.
export function verifyOrdinaryConnectEvent(
  verifier:Pick<Stripe.Webhooks,'constructEvent'>,
  raw:Buffer,signature:string,secret:string,livemode:boolean,platformId:string,
):ConnectEvent{
  const event=verifier.constructEvent(raw,signature,secret);
  if(event.livemode!==livemode)throw new Error('Wrong Stripe event mode.');
  if(event.type!=='account.updated')return {kind:'ignore'};
  if(!event.account||event.data.object?.object!=='account'||event.account!==event.data.object?.id||
    event.account===platformId||!ordinaryAccountId.test(event.account))throw new Error('Wrong Stripe account scope.');
  return {kind:'seller',accountId:event.account};
}

export function verifyOrdinaryV2ConnectEvent(
  stripe:Pick<Stripe,'parseEventNotification'>,
  raw:Buffer,signature:string,secret:string,livemode:boolean,platformId:string,
):ConnectEvent{
  const event=stripe.parseEventNotification(raw,signature,secret);
  if(event.livemode!==livemode)throw new Error('Wrong Stripe event mode.');
  switch(event.type){
    case 'v2.core.account.updated':
    case 'v2.core.account[configuration.merchant].capability_status_updated':
    case 'v2.core.account[requirements].updated': {
      const related=event.related_object;
      if(related.type!=='v2.core.account'||related.id===platformId||!ordinaryAccountId.test(related.id))
        throw new Error('Wrong Stripe account scope.');
      return {kind:'seller',accountId:related.id};
    }
    default:return {kind:'ignore'};
  }
}
