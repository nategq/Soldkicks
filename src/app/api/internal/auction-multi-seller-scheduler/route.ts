import {after} from 'next/server';
import {multiSellerLiveScheduler} from '@/lib/soldkicks-multi-seller-auction-live-transport.mjs';
import {multiSellerLiveRuntime} from '@/lib/soldkicks-multi-seller-auction-live-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;

export function HEAD(request:Request){
  return multiSellerLiveScheduler(request,{
    ...multiSellerLiveRuntime,
    defer:(work:()=>Promise<void>)=>after(work),
    reportReview:()=>{console.warn('SoldKicks multi-seller auction scheduler needs review');},
  });
}
