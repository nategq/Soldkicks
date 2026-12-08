import Stripe from 'stripe';
import {admin} from '@/lib/server';
import {handleAuctionLiveReadiness} from '@/lib/soldkicks-auction-live-readiness.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
async function gateway(request:Request){
  return handleAuctionLiveReadiness(request,{
    env:process.env,
    makeStripe(key:string){
      const client=new Stripe(key,{timeout:7000,maxNetworkRetries:0});
      return {accounts:{retrieve:(account?:string)=>client.accounts.retrieve(account??null)},webhooks:client.webhooks};
    },
    async readPilotBinding({profileId,accountId}:{profileId:string;accountId:string}){
      const {data,error}=await admin().from('soldkicks_live_direct_seller_pilot').select('stripe_account_id')
        .eq('profile_id',profileId).eq('stripe_account_id',accountId).not('consent_at','is',null).maybeSingle();
      if(error)throw Error('Private seller binding unavailable');
      return data?.stripe_account_id??null;
    }
  });
}
export const GET=gateway;
export const POST=gateway;
