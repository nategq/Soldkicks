import Stripe from 'stripe';
import {receiveDirectAuctionTerminal} from '@/lib/soldkicks-live-direct-auction-terminal-entry.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export function POST(request:Request){
  // A runtime env edit cannot bypass this release's verify-only routing.
  if(process.env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE!=='verify')
    return Response.json({error:'Unavailable'},{status:404,headers:{'Cache-Control':'private, no-store'}});
  return receiveDirectAuctionTerminal(request,{
    env:process.env,
    verifySignature:(raw:Buffer,signature:string,secret:string,tolerance:number)=>
      Stripe.webhooks.constructEventAsync(raw,signature,secret,tolerance),
    makeStripe:()=>{throw Error('Auction worker mutations are unavailable in this build');},
    rpc:async()=>{throw Error('Auction worker mutations are unavailable in this build');},
  });
}
