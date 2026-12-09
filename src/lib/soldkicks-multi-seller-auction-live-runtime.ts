import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {liveMultiSellerRpcPrefix} from './soldkicks-multi-seller-auction-live-transport.mjs';

const publicReads=new Set(['soldkicks_auction_read_multi_seller_round','soldkicks_auction_read_multi_seller_binding']);
const ops=new Set(['assert_scope','read_exact_room_round','acquire_mapped_round','read_exact_claim','reserve_provider_lane',
  'bind_provider_intent','consume_verified_terminal','release_paid_room','list_due_rounds','read_winner_auth_claim','reserve_winner_auth']);
const liveRef='https://aloahvgxogdhyflipppr.supabase.co';

export const multiSellerLiveRuntime={
  env:process.env,
  viewer,
  makeStripe(key:string){
    if(process.env.VERCEL_ENV!=='production'||process.env.NEXT_PUBLIC_SUPABASE_URL!==liveRef||
      !/^rk_live_[A-Za-z0-9]{16,}$/.test(key)||
      ![process.env.SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_KEY,
        process.env.SOLDKICKS_MULTI_SELLER_AUCTION_RECONCILE_KEY].includes(key))
      throw Error('Multi-seller restricted Stripe role unavailable');
    return new Stripe(key,{timeout:7000,maxNetworkRetries:0});
  },
  async rpc(name:string,args:Record<string,unknown>){
    if(process.env.VERCEL_ENV!=='production'||process.env.NEXT_PUBLIC_SUPABASE_URL!==liveRef||
      !(publicReads.has(name)||(name.startsWith(liveMultiSellerRpcPrefix)&&ops.has(name.slice(liveMultiSellerRpcPrefix.length)))))
      throw Error('Multi-seller live database role unavailable');
    const {data,error}=await admin().rpc(name,args);
    if(error){
      // An absent attestation endpoint is the expected pre-activation state.
      if(name===liveMultiSellerRpcPrefix+'assert_scope'&&['PGRST202','42883'].includes(error.code))return null;
      throw Error('Multi-seller live database role unavailable');
    }
    return data;
  },
};
