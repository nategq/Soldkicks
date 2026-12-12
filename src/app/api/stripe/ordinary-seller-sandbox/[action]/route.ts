import 'server-only';
import Stripe from 'stripe';
import {viewer} from '@/lib/server';
import {hostedOrdinarySandboxHandler} from '@/lib/ordinary-seller-sandbox-hosted.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
function dispatch(request:Request){
 return hostedOrdinarySandboxHandler({
  viewer:async()=>{
   const user=await viewer();
   return user?{id:user.id,emailVerified:Boolean(user.email_confirmed_at),isAnonymous:user.is_anonymous!==false}:null;
  },
  stripeFactory:(key:string)=>new Stripe(key,{maxNetworkRetries:0,timeout:8000}),
 })(request);
}
export const POST=dispatch;
export const GET=dispatch;
