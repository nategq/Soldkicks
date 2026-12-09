import {hostedMultiSellerLiveBrowser} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';

export const dynamic='force-dynamic';
export const runtime='nodejs';

async function handle(request:Request){
 try{return await hostedMultiSellerLiveBrowser().handle(request);}
 catch{return Response.json({state:'unavailable'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
export const GET=handle;
export const POST=handle;
