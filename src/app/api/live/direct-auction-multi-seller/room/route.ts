import {hostedMultiSellerLiveBrowser} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';
import {isLiveAuctionVerificationRoom,readLiveAuctionVerification} from '@/lib/soldkicks-live-auction-browser-verification.mjs';
import {viewer} from '@/lib/server';

export const dynamic='force-dynamic';
export const runtime='nodejs';

async function handle(request:Request){
 try{
   if(request.method==='GET'&&new URL(request.url).searchParams.getAll('roomId').some(isLiveAuctionVerificationRoom))
     return await readLiveAuctionVerification(request,{viewer});
   return await hostedMultiSellerLiveBrowser().handle(request);
 }
 catch{return Response.json({state:'unavailable'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
export const GET=handle;
export const POST=handle;
