import {openAuctionObservationRuntime} from '@/lib/soldkicks-open-auction-observation-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export function GET(request:Request){
  return openAuctionObservationRuntime().get(request);
}
