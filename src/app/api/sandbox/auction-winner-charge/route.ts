import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {handleWinnerAuction,handleWinnerAuctionRoom} from '@/lib/seller-direct-auction-winner-charge.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request) {
  return handleWinnerAuction(request,{env:process.env,Stripe,client:admin,loadViewer:viewer});
}

export async function GET(request:Request) {
  return handleWinnerAuctionRoom(request,{env:process.env,Stripe,client:admin,loadViewer:viewer});
}
