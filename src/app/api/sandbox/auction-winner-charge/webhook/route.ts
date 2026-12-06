import Stripe from 'stripe';
import {admin} from '@/lib/server';
import {handleWinnerAuctionWebhook} from '@/lib/seller-direct-auction-winner-charge.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request) {
  return handleWinnerAuctionWebhook(request,{env:process.env,Stripe,client:admin});
}
