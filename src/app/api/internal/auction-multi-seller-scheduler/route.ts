import {after} from 'next/server';
import Stripe from 'stripe';
import {admin} from '@/lib/server';
import {processMultiSellerEntryHoldCleanup} from '@/lib/soldkicks-multi-seller-auction-live-entry-holds.mjs';
import {multiSellerLiveScheduler} from '@/lib/soldkicks-multi-seller-auction-live-transport.mjs';
import {multiSellerLiveRuntime} from '@/lib/soldkicks-multi-seller-auction-live-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;

// An intake pause must not prevent release of a bound, interrupted hold.
// Deliberately do not read the public browser enablement flag.
function entryHoldKey(){
  const env=process.env;
  const key=env.SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY;
  if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_APP_URL!=='https://soldkicks.com'||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co'||env.STRIPE_MODE!=='test'||
    env.SOLDKICKS_MULTI_SELLER_AUCTION_SETTLEMENT!=='drain'||
    !key||!/^rk_live_[A-Za-z0-9]{16,}$/.test(key)||
    Object.entries(env).some(([name,value])=>name!=='SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY'&&value===key))
    return null;
  return key;
}
async function cleanupEntryHolds(){
  const key=entryHoldKey();
  if(!key)return {state:'review'};
  const stripe=new Stripe(key,{timeout:7000,maxNetworkRetries:0});
  return processMultiSellerEntryHoldCleanup({stripe,async rpc(name:string,args:Record<string,unknown>){
    if(!['soldkicks_auction_multi_live_list_entry_hold_cleanup','soldkicks_auction_multi_live_finish_entry_hold_cleanup'].includes(name))
      throw Error('Independent auction hold recovery unavailable');
    const {data,error}=await admin().rpc(name,args);
    if(error)throw Error('Independent auction hold recovery unavailable');
    return data;
  }});
}

export function HEAD(request:Request){
  return multiSellerLiveScheduler(request,{
    ...multiSellerLiveRuntime,
    cleanupEntryHolds,
    cleanupConfigured:()=>Boolean(entryHoldKey()),
    // Stock retirement is DB-only. No credentials or provider operations enter this path.
    async listUnpaidStockReleases(limit:number){
      const {data,error}=await admin().rpc('soldkicks_auction_multi_live_list_unpaid_stock_releases',{p_limit:limit});
      if(error)throw Error('Independent auction stock discovery unavailable');
      return data;
    },
    async releaseUnpaidStock({roomId,roundId}:{roomId:string;roundId:string}){
      const {data,error}=await admin().rpc('soldkicks_auction_multi_live_release_unpaid_stock',{p_room:roomId,p_round:roundId});
      if(error)throw Error('Independent auction stock release unavailable');
      return data;
    },
    defer:(work:()=>Promise<void>)=>after(work),
    reportReview:()=>{console.warn('SoldKicks multi-seller auction scheduler needs review');},
  });
}
