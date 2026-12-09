import {readMultiSellerSandboxReceipt} from '@/lib/soldkicks-multi-seller-auction-sandbox-receipt.mjs';
import {multiSellerAuctionSandboxRuntime} from '@/lib/soldkicks-multi-seller-auction-sandbox-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET(request:Request){
 return readMultiSellerSandboxReceipt(request,multiSellerAuctionSandboxRuntime);
}
