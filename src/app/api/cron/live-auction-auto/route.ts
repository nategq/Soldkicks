import {timingSafeEqual} from 'node:crypto';
import {admin} from '@/lib/server';
import {auctionPayEnabled,processLiveWinner,releaseUnusedLiveBidHolds,stripeLiveMode} from '@/lib/live-auction-payment';

export const maxDuration=60;
export async function GET(request:Request){
  const secret=process.env.CRON_SECRET;
  if(!secret||!auctionPayEnabled())return new Response(null,{status:404});
  const provided=Buffer.from(request.headers.get('authorization')??'');
  const wanted=Buffer.from('Bearer '+secret);
  if(provided.length!==wanted.length||!timingSafeEqual(provided,wanted))return new Response(null,{status:401});
  const {data,error}=await admin().rpc('list_due_automatic_live_winners',{p_mode:stripeLiveMode()});
  if(error)return new Response(null,{status:503});
  const [result,released]=await Promise.all([
    Promise.allSettled((data as {listing_id:string}[]).map(item=>processLiveWinner(item.listing_id))),
    releaseUnusedLiveBidHolds(),
  ]);
  return Response.json({checked:result.length,retries:result.filter(item=>item.status==='rejected').length,released});
}
