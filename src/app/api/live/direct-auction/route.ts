import {buildDirectAuctionBrowserEntry} from '../../../../lib/soldkicks-direct-auction-browser-entry.mjs';
import {readAuctionPreviewScope} from '../../../../lib/soldkicks-direct-auction-preview-scope.mjs';

export const dynamic='force-dynamic';
export const runtime='nodejs';

const unavailable=buildDirectAuctionBrowserEntry(undefined);
async function handle(request:Request){
  // No Stripe SDK, Supabase service client, or runtime composition gets loaded
  // for a production/legacy/unknown deployment.
  if(!readAuctionPreviewScope())return unavailable(request);
  try{
    const {hostedAuctionPreviewBrowser}=await import('../../../../lib/soldkicks-direct-auction-preview-runtime');
    return await hostedAuctionPreviewBrowser()(request);
  }catch{return unavailable(request);}
}

export const GET=handle;
export const POST=handle;
