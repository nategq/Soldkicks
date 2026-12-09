import {multiSellerLiveWinnerAuth} from '@/lib/soldkicks-multi-seller-auction-live-transport.mjs';
import {multiSellerLiveRuntime} from '@/lib/soldkicks-multi-seller-auction-live-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){
  return multiSellerLiveWinnerAuth(request,multiSellerLiveRuntime);
}
