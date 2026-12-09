import {multiSellerLiveWebhook} from '@/lib/soldkicks-multi-seller-auction-live-transport.mjs';
import {multiSellerLiveRuntime} from '@/lib/soldkicks-multi-seller-auction-live-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){
  return multiSellerLiveWebhook(request,{
    ...multiSellerLiveRuntime,
    reportVerificationFailure(stage:string,status:number|null){
      console.warn('SoldKicks live Connect verification retry',stage,status??'no_provider_status');
    },
  });
}
