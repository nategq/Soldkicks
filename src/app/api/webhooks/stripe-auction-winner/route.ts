import Stripe from 'stripe';
import {admin} from '@/lib/server';
import {receiveDirectAuctionTerminal} from '@/lib/soldkicks-live-direct-auction-terminal-entry.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export function POST(request:Request){
  return receiveDirectAuctionTerminal(request,{
    env:process.env,
    verifySignature:(raw:Buffer,signature:string,secret:string,tolerance:number)=>
      Stripe.webhooks.constructEventAsync(raw,signature,secret,tolerance),
    makeStripe:(key:string)=>new Stripe(key,{timeout:7000,maxNetworkRetries:0}),
    async rpc(name:string,args:Record<string,unknown>){
      const {data,error}=await admin().rpc(name,args);
      if(error)throw Error('Auction settlement database unavailable');
      return data;
    },
  });
}
