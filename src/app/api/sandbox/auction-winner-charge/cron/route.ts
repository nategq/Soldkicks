import {timingSafeEqual} from 'node:crypto';
import Stripe from 'stripe';
import {admin} from '@/lib/server';
import {handleWinnerAuctionCron,winnerAuctionPreview} from '@/lib/seller-direct-auction-winner-charge.mjs';

export const runtime='nodejs';
export const maxDuration=60;

export async function GET(request:Request){
  const secret=process.env.SOLDKICKS_WINNER_QA_CRON_SECRET;
  if(!winnerAuctionPreview(process.env)||!secret||secret.length<32)return new Response(null,{status:404});
  const received=Buffer.from(request.headers.get('authorization')??'');
  const expected=Buffer.from('Bearer '+secret);
  if(received.length!==expected.length||!timingSafeEqual(received,expected))return new Response(null,{status:401});
  return handleWinnerAuctionCron({env:process.env,Stripe,client:admin});
}
