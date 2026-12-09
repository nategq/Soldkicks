import Stripe from 'stripe';
import {admin,requireMarketplaceAccess,viewer} from '@/lib/server';
import {buildOpenSellerOnboarding,openSellerOnboardingScope} from './soldkicks-open-seller-onboarding.mjs';

export function hostedOpenSellerOnboarding(){
  const scope=openSellerOnboardingScope();
  if(!scope||typeof scope.key!=='string')return buildOpenSellerOnboarding();
  const prefix=scope.livemode?'soldkicks_auction_':'soldkicks_auction_preview_';
  async function rpc(name:string,args:Record<string,unknown>){
    const {data,error}=await admin().rpc(prefix+name,args);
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
      ...(scope.livemode?{attest:(actor:string,account:string,eligible:boolean)=>rpc('record_multi_seller_eligibility',{
        p_actor:actor,p_account:account,p_eligible:eligible,
      })}:{async attestHistorical(name:string,args:Record<string,unknown>){
        if(name!=='soldkicks_auction_multi_test_attest_historical_seller')return false;
        const {data,error}=await admin().rpc(name,args);
        return !error&&data===true;
      }}),
    },
  });
}
