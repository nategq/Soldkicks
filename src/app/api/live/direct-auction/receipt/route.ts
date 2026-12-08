import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {readHostedAuctionPreviewReceipt} from '@/lib/soldkicks-direct-auction-preview-receipt.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){
  return readHostedAuctionPreviewReceipt(request,{
    env:process.env,
    async viewVerifiedSession(){
      const u=await viewer();
      return u&&!u.is_anonymous?{id:u.id,emailVerified:Boolean(u.email_confirmed_at)}:null;
    },
    makeStripe:(key:string)=>new Stripe(key,{timeout:7000,maxNetworkRetries:0}),
    async rpc(name:string,args:Record<string,unknown>){
      if(!['soldkicks_auction_preview_assert_scope','soldkicks_auction_preview_read_buyer_receipt_order','soldkicks_auction_preview_buyer_receipt_evidence'].includes(name))
        throw Error('Unexpected operation');
      const {data,error}=await admin().rpc(name,args);
      if(error)throw Error('Sandbox receipt unavailable');
      return data;
    },
  });
}
