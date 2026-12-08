import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {handleAuctionCaptureReview} from '@/lib/soldkicks-auction-capture-review.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
async function route(request:Request){
 return handleAuctionCaptureReview(request,{env:process.env,viewer,pilotSeller:true,
  async rpc(name:string,args:Record<string,unknown>){
   const {data,error}=await admin().rpc(name,args);
   if(error)throw new Error('Auction review unavailable');
   return data;
  },
  makeStripe(key:string){
   const client=new Stripe(key,{timeout:7000,maxNetworkRetries:0});
   return {
    accounts:{retrieve:()=>client.accounts.retrieve(null)},
    paymentIntents:{retrieve:(id:string,params:Stripe.PaymentIntentRetrieveParams,options:Stripe.RequestOptions)=>client.paymentIntents.retrieve(id,params,options)},
    refunds:{list:(params:Stripe.RefundListParams,options:Stripe.RequestOptions)=>client.refunds.list(params,options)},
   };
  }
 });
}
export const GET=route;
export const POST=route;
