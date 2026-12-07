import Stripe from 'stripe';
import {admin,requireListingTradeAccess,viewer} from '@/lib/server';
import {handleDirectSandboxCheckout} from '@/lib/seller-direct-sandbox-routes.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
  return handleDirectSandboxCheckout(request,{
    env:process.env,Stripe,client:admin,loadBuyer:viewer,
    listingAllowed:async (listingId:string,buyerId:string)=>{
      await requireListingTradeAccess(listingId,buyerId);
      return true;
    },
  });
}
