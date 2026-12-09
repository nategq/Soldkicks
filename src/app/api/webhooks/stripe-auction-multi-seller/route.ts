import {multiSellerLiveWebhook} from '@/lib/soldkicks-multi-seller-auction-live-transport.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

// This release compiles an unavailable route, not a live payment switch.
// A separate review must bind the attested writer schema and restricted SDK.
const closed={
  env:Object.freeze({}),
  makeStripe:()=>{throw Error('Multi-seller production writes are not wired');},
  rpc:async()=>{throw Error('Multi-seller production writes are not wired');},
};
export function POST(request:Request){
  return multiSellerLiveWebhook(request,closed);
}
