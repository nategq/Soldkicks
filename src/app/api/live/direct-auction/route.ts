import {buildDirectAuctionBrowserEntry} from '../../../../lib/soldkicks-direct-auction-browser-entry.mjs';
import {readAuctionPreviewScope} from '../../../../lib/soldkicks-direct-auction-preview-scope.mjs';

import {readLiveAuctionBrowserScope} from '../../../../lib/soldkicks-live-direct-auction-browser-scope.mjs';

export const dynamic='force-dynamic';
export const runtime='nodejs';

const unavailable=buildDirectAuctionBrowserEntry(undefined);
async function handle(request:Request){
  if(readLiveAuctionBrowserScope()){
    try{
      const {hostedLiveAuctionBrowser}=await import('../../../../lib/soldkicks-live-direct-auction-browser-runtime');
      return await hostedLiveAuctionBrowser()(request);
    }catch{return unavailable(request);}
  }
  if(!readAuctionPreviewScope())return unavailable(request);
  try{
    const {hostedAuctionPreviewBrowser}=await import('../../../../lib/soldkicks-direct-auction-preview-runtime');
    return await hostedAuctionPreviewBrowser()(request);
  }catch{return unavailable(request);}
}

export const GET=handle;
export const POST=handle;
