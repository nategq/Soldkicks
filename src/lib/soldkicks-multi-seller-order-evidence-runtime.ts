import 'server-only';
import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {buildMultiSellerOrderEvidence} from './soldkicks-multi-seller-order-evidence.mjs';
import {readMultiSellerOrderEvidenceKey} from './soldkicks-multi-seller-order-evidence-http.mjs';

type Actor={id:string;emailVerified:boolean;isAnonymous:boolean};
const rpcName='soldkicks_auction_read_multi_seller_order_evidence';

export const multiSellerOrderEvidenceRuntime={
  env:process.env,
  async viewer(){
    const user=await viewer();
    return user?{id:user.id,emailVerified:Boolean(user.email_confirmed_at),isAnonymous:user.is_anonymous!==false}:null;
  },
  async observe({key,orderId,viewer:actor,receiptFor}:{key:string;orderId:string;viewer:Actor;receiptFor?:{intentId:string;amountCents:number}}){
    if(key!==readMultiSellerOrderEvidenceKey())return null;
    // Only pass read operations, not a Stripe client with write capabilities.
    const stripe=new Stripe(key,{timeout:5000,maxNetworkRetries:0});
    const observe=buildMultiSellerOrderEvidence({
      async rpc(name:string,args:Record<string,unknown>){
        if(name!==rpcName||args.p_actor!==actor.id||args.p_order!==orderId)throw Error('Order evidence unavailable');
        const {data,error}=await admin().rpc(rpcName,{p_actor:actor.id,p_order:orderId});
        if(error)throw Error('Order evidence unavailable');
        return data;
      },
      readStripe:{
        accounts:{retrieve:()=>stripe.accounts.retrieve(null)},
        paymentIntents:{retrieve:(id:string,params:Stripe.PaymentIntentRetrieveParams,scope:Stripe.RequestOptions)=>
          stripe.paymentIntents.retrieve(id,params,scope)},
        refunds:{list:(params:Stripe.RefundListParams,scope:Stripe.RequestOptions)=>stripe.refunds.list(params,scope)},
      },
    });
    return observe({orderId,viewer:actor,receiptFor});
  },
};
