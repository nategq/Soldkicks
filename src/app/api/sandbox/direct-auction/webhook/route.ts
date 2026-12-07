import Stripe from 'stripe';
import {admin} from '@/lib/server';
import {handleDirectSandboxAuctionWebhook} from '@/lib/seller-direct-auction-routes.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request) {
  return handleDirectSandboxAuctionWebhook(request,{env:process.env,Stripe,client:admin});
}
