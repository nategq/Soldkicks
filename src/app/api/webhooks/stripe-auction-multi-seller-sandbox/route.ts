import {multiSellerAuctionSandboxRuntime} from '@/lib/soldkicks-multi-seller-auction-sandbox-runtime';
import {multiSellerSandboxWebhook} from '@/lib/soldkicks-multi-seller-auction-sandbox-transport.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function POST(request:Request){
  return multiSellerSandboxWebhook(request,multiSellerAuctionSandboxRuntime);
}
