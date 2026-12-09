import Link from 'next/link';
import {notFound} from 'next/navigation';
import MultiSellerAuctionPanel from '@/app/live/[streamId]/MultiSellerAuctionPanel';
import {canReadLiveAuctionVerification,liveAuctionVerificationRoomId} from '@/lib/soldkicks-live-auction-browser-verification.mjs';
import {viewer} from '@/lib/server';

export const dynamic='force-dynamic';
export const metadata={title:'Auction verification · Seller Studio',robots:{index:false,follow:false}};

export default async function AuctionVerificationStudioPage(){
  if(!canReadLiveAuctionVerification(await viewer()))notFound();

  return <section className="mx-auto max-w-3xl space-y-4">
    <h1>Seller dashboard verification</h1>
    <p>Read-only auction controls for production build <code>{process.env.VERCEL_GIT_COMMIT_SHA}</code>.</p>
    <MultiSellerAuctionPanel roomId={liveAuctionVerificationRoomId} role="seller" verification/>
    <Link href={'/live/'+liveAuctionVerificationRoomId} className="button">Open buyer verification room</Link>
  </section>;
}
