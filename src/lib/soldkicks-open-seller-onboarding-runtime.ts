import Stripe from 'stripe';
import {admin,requireMarketplaceAccess,viewer} from '@/lib/server';
import {buildOpenSellerOnboarding,openSellerPreviewScope} from './soldkicks-open-seller-onboarding.mjs';

export function hostedOpenSellerOnboarding(){
  const scope=openSellerPreviewScope();
  if(!scope||typeof scope.key!=='string')return buildOpenSellerOnboarding();
  async function rpc(name:string,args:Record<string,unknown>){
    const {data,error}=await admin().rpc('soldkicks_auction_preview_'+name,args);
    if(error)throw Error('Seller enrollment is unavailable');
    return data;
  }
  return buildOpenSellerOnboarding({
    scope,stripe:new Stripe(scope.key,{timeout:8000,maxNetworkRetries:0}),
    async viewer(){
      const u=await viewer();
      return u?{id:u.id,emailVerified:Boolean(u.email_confirmed_at),isAnonymous:u.is_anonymous===true}:null;
    },
    async mayEnroll(actorId:string){await requireMarketplaceAccess(actorId,true);return true;},
    db:{
      get:(actor:string)=>rpc('read_multi_seller_enrollment',{p_actor:actor}),
      reserve:(actor:string,consent:string)=>rpc('reserve_multi_seller',{p_actor:actor,p_consent:consent}),
      bind:(actor:string,attempt:string,account:string)=>rpc('bind_multi_seller',{
        p_actor:actor,p_request_key:attempt,p_account:account,
      }),
    },
  });
}
