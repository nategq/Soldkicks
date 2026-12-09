import {openAuctionPreparationRuntime} from '@/lib/soldkicks-open-auction-preparation-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export function POST(request:Request){
  return openAuctionPreparationRuntime()(request);
}
