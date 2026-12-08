import Stripe from 'stripe';
import {admin} from '@/lib/server';
import {receiveDirectAuctionPreviewTerminal} from '@/lib/soldkicks-direct-auction-preview-settlement.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
  return receiveDirectAuctionPreviewTerminal(request,{
    env:process.env,
    makeStripe:(key:string)=>new Stripe(key,{timeout:7000,maxNetworkRetries:0}),
    async rpc(name:string,args:Record<string,unknown>){
      const {data,error}=await admin().rpc(name,args);
      if(error)throw Error('Preview auction database unavailable');
      return data;
    }
  });
}
