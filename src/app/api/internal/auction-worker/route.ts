import Stripe from 'stripe';
import {after} from 'next/server';
import {processEntryHoldCleanup} from '@/lib/soldkicks-auction-entry-hold-cleanup.mjs';
import {admin} from '@/lib/server';
import {approvedWorkerSeller,handleAuctionDispatch,handleAuctionWorker,productionConnectPlatform} from '@/lib/soldkicks-auction-worker-http.mjs';
import {buildApprovedSellerAuctionProvider} from '@/lib/soldkicks-auction-approved-seller-provider.mjs';
import {buildAuctionSettlementStore} from '@/lib/soldkicks-live-direct-auction-settlement-store.mjs';
import {processMappedAuctionTick} from '@/lib/soldkicks-live-direct-auction-pipeline.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
type ExactRound={roomId:string;roundId:string};
type Mapping=ExactRound&{sellerId:string;sellerAccount:string};

async function serviceRpc(name:string,args:Record<string,unknown>){
  const {data,error}=await admin().rpc(name,args);
  if(error)throw Error('Auction worker database unavailable');
  return data;
}
const readExactRound=(ids:ExactRound)=>serviceRpc('soldkicks_auction_read_exact_room_round',
  {p_room:ids.roomId,p_round:ids.roundId}) as Promise<Mapping|null>;

async function runExactRound(ids:ExactRound){
    const key=process.env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY;
    const pilot=approvedWorkerSeller(process.env);
    if(!pilot||!key||!/^rk_live_[A-Za-z0-9]{16,}$/.test(key)||
      [process.env.STRIPE_SECRET_KEY,process.env.STRIPE_LIVE_SECRET_KEY,process.env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY,
        process.env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_KEY,process.env.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY].includes(key))
      return {state:'review'};
    const initial=await readExactRound(ids);
    if(!initial||initial.roomId!==ids.roomId||initial.roundId!==ids.roundId||
      initial.sellerId!==pilot.profileId||initial.sellerAccount!==pilot.accountId)return {state:'unavailable'};
    const stripe=new Stripe(key,{timeout:7000,maxNetworkRetries:0});
    // Must prove the actual restricted credential's owning platform; no
    // default-account fallback for connected seller intent mutations.
    const platform=await stripe.accounts.retrieve(null);
    if(platform.id!==productionConnectPlatform)return {state:'review'};
    const provider=buildApprovedSellerAuctionProvider({stripe,platformAccountId:platform.id,async resolveSeller(roundId:string,account:string){
      if(ids.roundId!==roundId)return null;
      const room=await readExactRound(ids);
      if(!room||room.roomId!==ids.roomId||room.roundId!==ids.roundId||room.sellerAccount!==account||room.sellerId!==pilot.profileId||account!==pilot.accountId)return null;
      const {data,error}=await admin().from('soldkicks_live_direct_seller_pilot').select('stripe_account_id')
        .eq('profile_id',room.sellerId).eq('stripe_account_id',account).not('consent_at','is',null).maybeSingle();
      if(error)throw Error('Seller binding unavailable');
      return data?.stripe_account_id===account?{sellerAccount:account,profileId:pilot.profileId,approved:true}:null;
    }});
    return processMappedAuctionTick(ids,{serviceRpc,settlementStore:buildAuctionSettlementStore(serviceRpc),provider});
}

export async function POST(request:Request){
  return handleAuctionWorker(request,{env:process.env,readExactRound,runExactRound});
}

export async function HEAD(request:Request){
  return handleAuctionDispatch(request,{env:process.env,
    defer:work=>after(work),
    reportReview:()=>{console.warn('SoldKicks auction scheduler background work needs review');},
    async cleanupEntryHolds(){
      const key=process.env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY;
      if(!key)return {state:'review'};
      const stripe=new Stripe(key,{timeout:7000,maxNetworkRetries:0});
      return processEntryHoldCleanup({stripe,rpc:serviceRpc});
    },
    discoverDue:(limit:number)=>{
      const pilot=approvedWorkerSeller(process.env);
      if(!pilot)throw Error('Approved seller not configured');
      return serviceRpc('soldkicks_auction_list_due_mapped_pilot_rounds',
        {p_seller:pilot.profileId,p_account:pilot.accountId,p_limit:limit});
    },
    runExactRound});
}
