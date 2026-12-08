import Link from 'next/link';
import {notFound} from 'next/navigation';
import {admin,viewer} from '@/lib/server';
import {pilotCaptureOperatorArguments} from '@/lib/soldkicks-auction-capture-review.mjs';
import CaptureReview from '../../admin/auction-capture-review/review';

export const dynamic='force-dynamic';
export const metadata={title:'Seller Auction Payment Review',robots:{index:false,follow:false}};
export default async function Page(){
 const scope=pilotCaptureOperatorArguments(await viewer());
 if(!scope)notFound();
 const {data,error}=await admin().rpc('soldkicks_auction_is_pilot_capture_operator',scope);
 if(error||data!==true)notFound();
 return <section className="panel space-y-4">
  <Link href="/sell" className="underline">Back to Seller Studio</Link>
  <h1>Auction Payment Review</h1>
  <p>Only payments held for review from the approved SoldKicks pilot merchant appear here. Record an existing full refund verified by Stripe. This page cannot issue a refund or release stock.</p>
  <CaptureReview pilotSeller/>
 </section>;
}
