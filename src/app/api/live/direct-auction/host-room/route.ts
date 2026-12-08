import {readLiveAuctionBrowserScope} from '../../../../../lib/soldkicks-live-direct-auction-browser-scope.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){
  if(!readLiveAuctionBrowserScope())
    return Response.json({state:'unavailable'},{status:404,headers:{'Cache-Control':'private, no-store'}});
  const {prepareHostedLivePilotRoom}=await import('../../../../../lib/soldkicks-live-direct-auction-browser-runtime');
  return prepareHostedLivePilotRoom(request);
}
