import Link from 'next/link';
import {notFound} from 'next/navigation';
import {viewer} from '@/lib/server';
import {pinnedSoldKicksProductionAdmin,soldKicksAdminEmail} from '@/lib/soldkicks-admin-access.mjs';
import CaptureReview from './review';

export const dynamic='force-dynamic';
export const metadata={title:'Auction Payment Review'};
export default async function Page(){
 if(process.env.SOLDKICKS_DIRECT_AUCTION_OPERATOR_REVIEW!=='enabled'||!pinnedSoldKicksProductionAdmin()||
    !soldKicksAdminEmail(await viewer()))notFound();
 return <section className="panel space-y-4">
  <Link href="/admin" className="underline">Back to Admin</Link>
  <h1>Auction Payment Review</h1>
  <p>Shipping and relisting remain blocked for payments held for moderation. This screen records an existing, successful full refund. It does not issue a refund or release inventory.</p>
  <CaptureReview/>
 </section>;
}
