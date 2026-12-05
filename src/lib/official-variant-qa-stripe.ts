import 'server-only';
import Stripe from 'stripe';
import {RequestError} from './server';

export async function officialVariantQaStripe(key:string,account:string){
  const stripe=new Stripe(key,{timeout:12_000,maxNetworkRetries:1});
  if((await stripe.accounts.retrieve(null)).id!==account||
    (await stripe.balance.retrieve()).livemode!==false){
    throw new RequestError('Wrong SoldKicks Stripe Sandbox account or mode.',409);
  }
  return stripe;
}
