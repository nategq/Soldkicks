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
