import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {handleAuctionWinnerAuth} from '@/lib/soldkicks-live-direct-auction-winner-authentication.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){
 return handleAuctionWinnerAuth(request,{
  env:process.env,viewer,
  async rpc(name:string,args:Record<string,unknown>){
   const {data,error}=await admin().rpc(name,args);
   if(error)throw Error('Winner payment review unavailable');
   return data;
  },
  makeStripe(key:string){
   const stripe=new Stripe(key,{maxNetworkRetries:0,timeout:7000});
   return {
    accounts:{retrieve:()=>stripe.accounts.retrieve(null)},
    paymentIntents:{
     retrieve:(intentId:string,params:Stripe.PaymentIntentRetrieveParams,scope:Stripe.RequestOptions)=>stripe.paymentIntents.retrieve(intentId,params,scope),
     confirm:(intentId:string,params:Stripe.PaymentIntentConfirmParams,scope:Stripe.RequestOptions)=>stripe.paymentIntents.confirm(intentId,params,scope),
    },
   };
  },
 });
}
