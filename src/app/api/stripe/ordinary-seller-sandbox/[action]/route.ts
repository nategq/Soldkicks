import 'server-only';
import Stripe from 'stripe';
import {ordinarySandboxRequestActorSession} from '@/lib/ordinary-sandbox-actor-session';
import {viewer} from '@/lib/server';
import {hostedOrdinarySandboxHandler} from '@/lib/ordinary-seller-sandbox-hosted.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
function dispatch(request:Request){
 return hostedOrdinarySandboxHandler({
  request,verifiedSession:ordinarySandboxRequestActorSession(),
  viewer:async()=>{
   const user=await viewer();
   return user?{id:user.id,emailVerified:Boolean(user.email_confirmed_at),isAnonymous:user.is_anonymous!==false}:null;
  },
  stripeFactory:(key:string)=>{
   const stripe=new Stripe(key,{maxNetworkRetries:0,timeout:8000});
   return {
    accounts:{
     retrieve:(id:string|null)=>id===null?stripe.accounts.retrieveCurrent():stripe.accounts.retrieve(id),
     create:(params:Stripe.AccountCreateParams,options:Stripe.RequestOptions)=>stripe.accounts.create(params,options),
    },
    accountLinks:{create:(params:Stripe.AccountLinkCreateParams)=>stripe.accountLinks.create(params)},
   };
  },
 })(request);
}
export const POST=dispatch;
export const GET=dispatch;

